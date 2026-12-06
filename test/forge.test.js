import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import * as Blockly from 'blockly';
import { ESPLoader } from 'esptool-js';
import { boards, boardById, boardsForChip, pinMap } from '../shared/boards.js';
import { eligibleProjects, projectSketch } from '../shared/projects.js';
import { librarySpec } from '../server/libraries.js';
import { suggestedCode } from '../src/ai.js';
import { generateSketch } from '../src/blocks.js';
import { chooseFlashPort, choosePort, firmwareSelection, flashFirmware, flashRegions, parseAddress } from '../src/serial.js';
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

test('flashing requests permission immediately, then warns about erasing only if requested', async () => {
  const device = {};
  const choices = [];
  let select;
  const serial = { requestPort: () => { choices.push('port'); return new Promise((resolve) => { select = resolve; }); } };
  const confirmErase = () => { choices.push('confirm'); return false; };
  const cancelled = chooseFlashPort({ eraseAll: true }, serial, confirmErase);
  assert.deepEqual(choices, ['port']);
  select(device);
  assert.equal(await cancelled, undefined);
  assert.deepEqual(choices, ['port', 'confirm']);
  const nonDestructive = chooseFlashPort({ eraseAll: false }, serial, confirmErase);
  select(device);
  assert.equal(await nonDestructive, device);
  assert.deepEqual(choices, ['port', 'confirm', 'port']);
});

test('only non-empty .bin files can be armed for flashing', () => {
  const file = { name: 'old.BIN', size: 10 };
  assert.equal(firmwareSelection(file), file);
  assert.equal(firmwareSelection({ name: 'wrong.txt', size: 10 }), undefined);
  assert.equal(firmwareSelection({ name: 'empty.bin', size: 0 }), undefined);
});

function makeMergedImage(length, partitions, checksum = true) {
  const image = new Uint8Array(length).fill(0xff);
  const bytes = new DataView(image.buffer);
  let entry = 0x8000;
  for (const [type, subtype, start, size] of partitions) {
    bytes.setUint16(entry, 0x50aa, true);
    image.set([type, subtype], entry + 2);
    bytes.setUint32(entry + 4, start, true);
    bytes.setUint32(entry + 8, size, true);
    image.set(new TextEncoder().encode(`part-${start.toString(16)}\0`), entry + 12);
    bytes.setUint32(entry + 28, 0, true);
    entry += 32;
  }
  if (checksum) {
    const digest = createHash('md5').update(image.subarray(0x8000, entry)).digest();
    bytes.setUint16(entry, 0xebeb, true);
    image.set(digest, entry + 16);
  }
  return image;
}

function simulateFlash(t, memory) {
  let start, blocks;
  const verified = [];
  const loader = ESPLoader.prototype;
  t.mock.method(loader, 'main', async function () {
    this.chip = { CHIP_NAME: 'ESP32', BOOTLOADER_FLASH_OFFSET: 0x1000 };
    this.IS_STUB = true;
  });
  t.mock.method(loader, 'after', async () => {});
  t.mock.method(loader, 'flashDeflBegin', async function (size, compressedSize, address) {
    start = address;
    blocks = [];
    memory.fill(0xff, start, Math.ceil((start + size) / 0x1000) * 0x1000);
    return Math.ceil(compressedSize / this.FLASH_WRITE_SIZE);
  });
  t.mock.method(loader, 'flashDeflBlock', async (block) => { blocks.push(block); });
  t.mock.method(loader, 'flashDeflFinish', async () => { memory.set(inflateSync(Buffer.concat(blocks)), start); });
  t.mock.method(loader, 'flashMd5sum', async (address, size) => {
    verified.push([address, size]);
    return createHash('md5').update(memory.subarray(address, address + size)).digest('hex');
  });
  return verified;
}

function setEspImage(image, address, marker, hashAppended = false) {
  image.fill(0, address, address + 64);
  image.set([0xe9, 1], address);
  image[address + 23] = Number(hashAppended);
  new DataView(image.buffer).setUint32(address + 28, 16, true);
  image[address + 32] = marker;
  image[address + 63] = 0xef ^ marker;
  if (hashAppended) {
    image.set(createHash('sha256').update(image.subarray(address, address + 64)).digest(), address + 64);
  }
}

test('factory flash writes and verifies recovery and main apps while preserving NVS and its keys', async (t) => {
  const image = makeMergedImage(0xe1000, [
    [0, 0x10, 0xe0000, 0x40000], [1, 2, 0x9000, 0x4000], [1, 4, 0xd000, 0x1000],
    [1, 0, 0xe000, 0x2000], [0, 0, 0x10000, 0xd0000],
  ]);
  setEspImage(image, 0x1000, 1);
  setEspImage(image, 0x10000, 2);
  setEspImage(image, 0xe0000, 3, true);
  const memory = new Uint8Array(image.length).fill(0xa5);
  const verified = simulateFlash(t, memory);
  await flashFirmware({ getInfo: () => ({}) }, image, 0, () => {}, () => {}, { verify: true });
  assert.deepEqual(verified, [[0x1000, 0x7000], [0x8000, 0x1000], [0xe000, 0x2000], [0x10000, 0x1000], [0xe0000, 0x1000]]);
  assert.deepEqual(memory.subarray(0x1000, 0x9000), image.subarray(0x1000, 0x9000));
  assert.ok(memory.subarray(0x9000, 0xe000).every((byte) => byte === 0xa5));
  for (const [start, length] of [[0xe000, 0x2000], [0x10000, 64], [0xe0000, 96]]) {
    assert.deepEqual(memory.subarray(start, start + length), image.subarray(start, start + length));
  }
  assert.equal(memory[0x11000], 0xa5);
});

test('no-erase flashing writes and verifies an app signature trailer beyond the image digest', async (t) => {
  const image = makeMergedImage(0x14000, [[0, 0, 0x10000, 0x3000], [1, 0x82, 0x13000, 0x1000]]);
  setEspImage(image, 0x10000, 2, true);
  const signature = Uint8Array.of(0xe7, 0x12, 0x34);
  image.set(signature, 0x11000);
  image[0x13000] = 0x33;
  const memory = new Uint8Array(image.length).fill(0xa5);
  const verified = simulateFlash(t, memory);
  await flashFirmware({ getInfo: () => ({}) }, image, 0, () => {}, () => {}, { verify: true });
  assert.deepEqual(verified, [[0x8000, 0x1000], [0x10000, 0x2000]]);
  assert.deepEqual(memory.subarray(0x11000, 0x11003), signature);
  assert.ok(memory.subarray(0x12000).every((byte) => byte === 0xa5));
  const shortImage = image.subarray(0, 0x11003);
  assert.deepEqual((await flashRegions(shortImage, 0, false)).at(-1), {
    address: 0x10000, data: shortImage.subarray(0x10000),
  });
});

test('full-flash padding does not overwrite filesystems, crash dumps, or a blank OTA slot', async (t) => {
  const image = makeMergedImage(0x70000, [
    [1, 2, 0x9000, 0x5000], [1, 0, 0xe000, 0x2000], [0, 0x10, 0x10000, 0x20000],
    [0, 0x11, 0x30000, 0x20000], [1, 0x82, 0x50000, 0x1000], [1, 0x83, 0x51000, 0x1000],
    [1, 0x81, 0x52000, 0x1000], [1, 3, 0x53000, 0x1000],
  ]);
  setEspImage(image, 0x1000, 1);
  setEspImage(image, 0x10000, 2);
  const memory = new Uint8Array(image.length).fill(0xa5);
  const verified = simulateFlash(t, memory);
  await flashFirmware({ getInfo: () => ({}) }, image, 0, () => {}, () => {}, { verify: true });
  assert.deepEqual(verified, [[0x1000, 0x7000], [0x8000, 0x1000], [0xe000, 0x2000], [0x10000, 0x1000]]);
  assert.ok(memory.subarray(0x11000).every((byte) => byte === 0xa5));
});

test('a truncated later app aborts before any write even if the earlier app is valid', async (t) => {
  const image = makeMergedImage(0x30000, [[0, 0, 0x10000, 0x10000], [0, 0x10, 0x20000, 0x10000]]);
  setEspImage(image, 0x1000, 1);
  setEspImage(image, 0x10000, 2);
  setEspImage(image, 0x20000, 3, true);
  const write = t.mock.method(ESPLoader.prototype, 'writeFlash', async () => {});
  t.mock.method(ESPLoader.prototype, 'main', async function () {
    this.chip = { CHIP_NAME: 'ESP32', BOOTLOADER_FLASH_OFFSET: 0x1000 };
    this.IS_STUB = true;
  });
  await assert.rejects(
    flashFirmware({ getInfo: () => ({}) }, image.subarray(0, 0x20050), 0, () => {}, () => {}, { verify: true }),
    /Invalid ESP app at 0x20000: truncated checksum or SHA-256 digest. No firmware was written/,
  );
  assert.equal(write.mock.callCount(), 0);
  const oversized = image.slice();
  new DataView(oversized.buffer).setUint32(0x2001c, 0x10000, true);
  await assert.rejects(flashRegions(oversized, 0, false), /segment exceeds the file or partition/);
  const badMagic = image.slice();
  badMagic[0x20000] = 0xff;
  await assert.rejects(flashRegions(badMagic, 0, false), /bad image magic/);
  image[0x20020] ^= 1;
  await assert.rejects(flashRegions(image, 0, false), /checksum mismatch/);
  image[0x20020] ^= 1;
  image[0x20040] ^= 1;
  await assert.rejects(flashRegions(image, 0, false), /SHA-256 digest mismatch/);
});

function setOtaSequence(image, address, sequence) {
  const bytes = new DataView(image.buffer);
  bytes.setUint32(address, sequence, true);
  bytes.setUint32(address + 28, crc32(image.subarray(address, address + 4), 0xffffffff), true);
}

test('writing a new sketch replaces the valid selector for the previously active second OTA slot', async (t) => {
  const image = makeMergedImage(0x20000, [
    [1, 2, 0x9000, 0x5000], [1, 0, 0xe000, 0x2000],
    [0, 0x10, 0x10000, 0x20000], [0, 0x11, 0x30000, 0x20000],
  ], false);
  setOtaSequence(image, 0xe000, 1);
  setEspImage(image, 0x1000, 1);
  setEspImage(image, 0x10000, 2);
  const memory = new Uint8Array(0x50000).fill(0xff);
  setOtaSequence(memory, 0xf000, 2);
  setEspImage(memory, 0x30000, 3);
  const verified = simulateFlash(t, memory);
  await flashFirmware({ getInfo: () => ({}) }, image, 0, () => {}, () => {}, { verify: true });
  assert.deepEqual(memory.subarray(0xe000, 0x10000), image.subarray(0xe000, 0x10000));
  assert.equal(memory[0x10020], 2);
  assert.equal(memory[0x30020], 3);
  assert.deepEqual(verified, [[0x1000, 0x7000], [0x8000, 0x1000], [0xe000, 0x2000], [0x10000, 0x1000]]);
});

test('raw writes are used with erase, nonzero offsets, or an absent or invalid table', async () => {
  const image = makeMergedImage(0x10000, [[1, 2, 0x9000, 0x5000]]);
  assert.deepEqual(await flashRegions(image, 0, false), [{ address: 0x8000, data: image.subarray(0x8000, 0x9000) }]);
  assert.deepEqual(await flashRegions(image, 0, true), [{ address: 0, data: image }]);
  assert.deepEqual(await flashRegions(image, 0x10000, false), [{ address: 0x10000, data: image }]);
  const truncated = image.subarray(0, 0x801f);
  assert.deepEqual(await flashRegions(truncated, 0, false), [{ address: 0, data: truncated }]);
  image[0x8030] ^= 1;
  assert.deepEqual(await flashRegions(image, 0, false), [{ address: 0, data: image }]);
  image.fill(0xff);
  assert.deepEqual(await flashRegions(image, 0, false), [{ address: 0, data: image }]);
});

test('contiguous fallback still rejects a truncated ESP app headed at 0x10000', async () => {
  const image = new Uint8Array(0x10100).fill(0xff);
  setEspImage(image, 0x10000, 2);
  assert.deepEqual(await flashRegions(image, 0, false), [{ address: 0, data: image }]);
  await assert.rejects(flashRegions(image.subarray(0, 0x1003f), 0, false), /Invalid ESP app at 0x10000: truncated/);
  await assert.rejects(flashRegions(image.subarray(0x10000, 0x1003f), 0x10000, false), /Invalid ESP app at 0x10000: truncated/);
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
