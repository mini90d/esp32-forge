import assert from 'node:assert/strict';
import test from 'node:test';
import * as Blockly from 'blockly';
import { boards, boardById } from '../shared/boards.js';
import { eligibleProjects, projectSketch } from '../shared/projects.js';
import { suggestedCode } from '../src/ai.js';
import { generateSketch } from '../src/blocks.js';
import { parseAddress } from '../src/serial.js';

test('every board exposes its applicable starter projects only', () => {
  assert.equal(new Set(boards.map(({ id }) => id)).size, 7);
  for (const board of boards) {
    const ids = eligibleProjects(board).map(({ id }) => id);
    assert.deepEqual(ids, board.camera
      ? ['camera-serial', 'camera-web']
      : ['billiards', 'snake', 'pong', 'flappy']);
    for (const id of ids) {
      assert.match(projectSketch(board, id), /void setup\(/);
      assert.match(projectSketch(board, id), /void loop\(/);
    }
  }
  assert.throws(() => projectSketch(boardById('esp32-cam'), 'billiards'), /does not support/);
  const pool = projectSketch(boardById('m5paper'), 'billiards');
  assert.match(pool, /HAS_TOUCH = true/);
  assert.match(pool, /setEpdMode\(m5gfx::epd_mode_t::epd_fastest\)/);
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

test('flash addresses are hexadecimal and rejects malformed addresses', () => {
  assert.equal(parseAddress(' 0x0 '), 0);
  assert.equal(parseAddress('10000'), 0x10000);
  for (const value of ['', '-1', '0xW', '0x100000000']) assert.throws(() => parseAddress(value), /flash address/i);
});

test('only a fenced Arduino code suggestion can be inserted into the editor', () => {
  assert.equal(suggestedCode('Here is a sketch:\n```cpp\nvoid setup() {}\n```\nDone.'), 'void setup() {}');
  assert.equal(suggestedCode('Just an explanation.'), '');
});
