import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as Blockly from 'blockly';
import { boards, boardById, boardsForChip, pinMap } from '../shared/boards.js';
import { eligibleProjects, projectSketch } from '../shared/projects.js';
import { librarySpec } from '../server/libraries.js';
import { suggestedCode } from '../src/ai.js';
import { generateSketch } from '../src/blocks.js';
import { choosePort, firmwareSelection, flashRegions, parseAddress } from '../src/serial.js';
import { parseSample } from '../src/plotter.js';
import { parseProject, projectStore } from '../src/project-store.js';

test('every board exposes its applicable starter projects only', async () => {
  const loadText = (url) => readFile(url, 'utf8');
  assert.equal(new Set(boards.map(({ id }) => id)).size, 7);
  for (const board of boards) {
    const ids = eligibleProjects(board).map(({ id }) => id);
    assert.deepEqual(ids, board.camera
      ? ['camera-serial', 'camera-web']
      : ['billiards', 'snake', 'pong', 'flappy']);
    for (const id of ids) {
      const sketch = await projectSketch(board, id, loadText);
      assert.match(sketch, /void setup\(/);
      assert.match(sketch, /void loop\(/);
    }
  }
  await assert.rejects(() => projectSketch(boardById('esp32-cam'), 'billiards', loadText), /does not support/);
  const pool = await projectSketch(boardById('m5paper'), 'billiards', loadText);
  assert.match(pool, /HAS_TOUCH = true/);
  assert.match(pool, /setEpdMode\(m5gfx::epd_mode_t::epd_fastest\)/);
  assert.match(pool, /M5\.Display\.setClipRect/);
  assert.match(pool, /epd_mode_t::epd_quality/);
});

test('Blockly generates a nested button check and handles active-low LEDs', () => {
  const workspace = new Blockly.Workspace();
  try {
    const button = workspace.newBlock('forge_button');
    const led = workspace.newBlock('forge_led');
    button.getInput('DO').connection.connect(led.previousConnection);
    const wait = workspace.newBlock('forge_wait');
    led.nextConnection.connect(wait.previousConnection);
    assert.match(generateSketch(boardById('m5stickc-plus'), workspace), /if \(buttonDown\(\)\) \{\s+digitalWrite\(10, LOW\);\s+delay\(500\);\s+\}/);
    assert.throws(() => generateSketch(boardById('m5paper'), workspace), /no LED assigned/);
  } finally {
    workspace.dispose();
  }
});

test('the direct-flash camera sketch generates its AP password and can print it after startup', async () => {
  const sketch = await projectSketch(boardById('esp32-cam'), 'camera-web');
  assert.doesNotMatch(sketch, /forge-camera|password\s*=\s*"/);
  assert.match(sketch, /WiFi\.mode\(WIFI_AP\)[\s\S]*esp_fill_random\(entropy, sizeof\(entropy\)\)[\s\S]*WiFi\.softAP\(ssid, password\)/);
  assert.match(sketch, /Serial\.read\(\) == '\?'\) printCameraAccess\(\)/);
  assert.match(sketch, /Serial\.printf\("Wi-Fi network: %s\\nWi-Fi password: %s\\nOpen http:\/\/", ssid, password\)/);
});

test('flash addresses are hexadecimal and rejects malformed addresses', () => {
  assert.equal(parseAddress(' 0x0 '), 0);
  assert.equal(parseAddress('10000'), 0x10000);
  for (const value of ['', '-1', '0xW', '0x100000000']) assert.throws(() => parseAddress(value), /flash address/i);
});

test('serial operations ask again even when the first board is still authorized', async () => {
  const first = {}, second = {};
  const choices = [first, second];
  const serial = { requestPort: async () => choices.shift(), getPorts: async () => [first, second] };
  assert.equal(await choosePort(serial), first);
  assert.equal(await choosePort(serial), second);
  assert.equal(choices.length, 0);
});

test('only non-empty .bin files can be armed for flashing', () => {
  const file = { name: 'old.BIN', size: 10 };
  assert.equal(firmwareSelection(file), file);
  assert.equal(firmwareSelection({ name: 'wrong.txt', size: 10 }), undefined);
  assert.equal(firmwareSelection({ name: 'empty.bin', size: 0 }), undefined);
});

test('no-erase merged flashing writes only the bootloader, partition table and app', () => {
  for (const bootloaderAddress of [0x1000, 0]) {
    const merged = new Uint8Array(0x40000).fill(0xff);
    const bytes = new DataView(merged.buffer);
    for (const address of [bootloaderAddress, 0x10000]) {
      merged.set([0xe9, 1], address);
      merged[address + 23] = 1;
      bytes.setUint32(address + 28, 16, true);
    }
    bytes.setUint16(0x8000, 0x50aa, true);
    bytes.setUint8(0x8002, 1);
    bytes.setUint32(0x8004, 0x9000, true);
    bytes.setUint32(0x8008, 0x5000, true);
    bytes.setUint16(0x8020, 0x50aa, true);
    bytes.setUint8(0x8022, 0);
    bytes.setUint32(0x8024, 0x10000, true);
    bytes.setUint32(0x8028, 0x10000, true);
    merged[0xe000] = 1;

    const simulatedFlash = new Uint8Array(merged.length).fill(0xa5);
    const regions = flashRegions(merged, 0, bootloaderAddress, false);
    assert.deepEqual(regions.map(({ address, data }) => [address, data.length]), [
      [bootloaderAddress, 96], [0x8000, 0xc00], [0x10000, 96],
    ]);
    for (const { address, data } of regions) {
      simulatedFlash.fill(0xff, address, Math.ceil((address + data.length) / 0x1000) * 0x1000);
      simulatedFlash.set(data, address);
    }
    assert.ok(simulatedFlash.subarray(0x9000, 0x10000).every((value) => value === 0xa5));
    assert.equal(simulatedFlash[0x20000], 0xa5);
    assert.deepEqual(flashRegions(merged, 0, bootloaderAddress, true), [{ address: 0, data: merged }]);
    const raw = merged.subarray(0x10000, 0x10060);
    assert.deepEqual(flashRegions(raw, 0x10000, bootloaderAddress, false), [{ address: 0x10000, data: raw }]);
    bytes.setUint32(0x10000 + 28, 0x10000, true);
    assert.throws(() => flashRegions(merged, 0, bootloaderAddress, false), /Truncated ESP32 image/);
  }
});

test('only a fenced Arduino code suggestion can be inserted into the editor', () => {
  assert.equal(suggestedCode('Here is a sketch:\n```cpp\nvoid setup() {}\n```\nDone.'), 'void setup() {}');
  assert.equal(suggestedCode('Just an explanation.'), '');
});

test('local project snapshots retain code, board and blocks but exclude unknown fields', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  const store = projectStore(storage);
  const project = { version: 1, name: ' Demo ', boardId: 'm5paper', code: 'void setup() {}', blocks: {}, apiKey: 'excluded' };
  const entry = store.save(project, 'test-id');
  assert.deepEqual(parseProject(entry), { version: 1, name: 'Demo', boardId: 'm5paper', code: project.code, blocks: {} });
  store.save({ ...project, name: 'Revised' }, entry.id);
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].name, 'Revised');
  assert.equal(Object.hasOwn(store.list()[0], 'apiKey'), false);
  assert.throws(() => parseProject({ ...project, boardId: 'unknown' }), /Not a valid/);
  store.remove(entry.id);
  assert.deepEqual(store.list(), []);
});

test('plotter parses numeric and labeled lines while leaving freeform output in the console', () => {
  assert.deepEqual({ ...parseSample('temp:23.8 humidity=4e1') }, { temp: 23.8, humidity: 40 });
  assert.deepEqual({ ...parseSample('1, -2') }, { value1: 1, value2: -2 });
  assert.deepEqual({ ...parseSample('+23.8') }, { value: 23.8 });
  assert.deepEqual({ ...parseSample('gain:+2e-1') }, { gain: 0.2 });
  assert.equal(parseSample('++23.8'), null);
  assert.equal(parseSample('Booting board'), null);
  assert.equal(parseSample('a:Infinity'), null);
});

test('chip families narrow profiles without conflating ESP32 board variants', () => {
  assert.deepEqual(boardsForChip('ESP32-S3').map(({ id }) => id), ['t-embed']);
  assert.equal(boardsForChip('ESP32').length, 6);
  assert.match(pinMap(boardById('t-embed')), /LCD GPIOs: SCK 12, MOSI 11/);
  assert.match(pinMap(boardById('m5stickc-plus')), /GPIO10 \(active low\)/);
});

test('library installation accepts indexed names and versions, not options or URLs', () => {
  assert.equal(librarySpec('Adafruit SSD1306', '2.5.15'), 'Adafruit SSD1306@2.5.15');
  assert.throws(() => librarySpec('--git-url'), /exact Arduino/);
  assert.throws(() => librarySpec('https://example.com/library.zip'), /exact Arduino/);
  assert.throws(() => librarySpec('Adafruit GFX Library', '--overwrite'), /Enter a version/);
});
