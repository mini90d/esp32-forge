import * as Blockly from 'blockly';
import { hardwareCode } from '../shared/hardware.js';

const definitions = [
  { type: 'forge_led', message0: 'LED %1', args0: [{ type: 'field_dropdown', name: 'STATE', options: [['on', 'on'], ['off', 'off']] }], colour: 35 },
  { type: 'forge_wait', message0: 'wait %1 ms', args0: [{ type: 'field_number', name: 'MS', value: 500, min: 0, max: 60000, precision: 1 }], colour: 190 },
  { type: 'forge_button', message0: 'if button pressed %1', args0: [{ type: 'input_statement', name: 'DO' }], colour: 275 },
  { type: 'forge_text', message0: 'draw on screen %1 at x %2 y %3', args0: [
    { type: 'field_input', name: 'TEXT', text: 'Hello!' },
    { type: 'field_number', name: 'X', min: 0, value: 4, precision: 1 },
    { type: 'field_number', name: 'Y', min: 0, value: 4, precision: 1 },
  ], colour: 145 },
  { type: 'forge_clear', message0: 'clear screen', colour: 145 },
  { type: 'forge_serial', message0: 'print to serial %1', args0: [{ type: 'field_input', name: 'TEXT', text: 'Hello!' }], colour: 215 },
];
Blockly.defineBlocksWithJsonArray(definitions.map((def) => ({
  ...def, previousStatement: null, nextStatement: null, inputsInline: true,
})));

export function createWorkspace(container) {
  return Blockly.inject(container, {
    toolbox: { kind: 'flyoutToolbox', contents: definitions.map(({ type }) => ({ kind: 'block', type })) },
    trashcan: true,
    move: { scrollbars: true, drag: true, wheel: true },
  });
}

export function resizeWorkspace(workspace) {
  Blockly.svgResize(workspace);
}

export const saveBlocks = (workspace) => Blockly.serialization.workspaces.save(workspace);

export function restoreBlocks(workspace, blocks) {
  if (blocks) Blockly.serialization.workspaces.load(blocks, workspace);
  else workspace.clear();
}

export function validateBlocks(blocks) {
  if (!blocks) return;
  const workspace = new Blockly.Workspace();
  try { restoreBlocks(workspace, blocks); }
  finally { workspace.dispose(); }
}

export function generateSketch(board, workspace) {
  const generator = new Blockly.CodeGenerator('Arduino C++');
  generator.scrub_ = (block, code, thisOnly) => code + (thisOnly ? '' : generator.blockToCode(block.getNextBlock()));
  generator.forBlock.forge_led = (block) => {
    if (board.led === null) throw new Error(`${board.name} has no LED assigned in its profile.`);
    const high = (block.getFieldValue('STATE') === 'on') !== Boolean(board.ledActiveLow);
    return `digitalWrite(${board.led}, ${high ? 'HIGH' : 'LOW'});\n`;
  };
  generator.forBlock.forge_wait = (block) => `delay(${block.getFieldValue('MS')});\n`;
  generator.forBlock.forge_button = (block) => {
    if (board.button === null) throw new Error(`${board.name} has no button assigned in its profile.`);
    return `if (buttonDown()) {\n${generator.statementToCode(block, 'DO')}}\n`;
  };
  generator.forBlock.forge_serial = (block) => `Serial.println(${JSON.stringify(block.getFieldValue('TEXT'))});\n`;
  generator.forBlock.forge_text = (block) => {
    if (!board.driver) throw new Error(`${board.name} has no display.`);
    return `screen.setTextColor(INK);\nscreen.setCursor(${block.getFieldValue('X')}, ${block.getFieldValue('Y')});\nscreen.print(${JSON.stringify(block.getFieldValue('TEXT'))});\nrefreshScreen();\n`;
  };
  generator.forBlock.forge_clear = () => {
    if (!board.driver) throw new Error(`${board.name} has no display.`);
    return 'screen.fillScreen(BG);\nrefreshScreen();\n';
  };
  const body = generator.prefixLines(generator.workspaceToCode(workspace), '  ');
  return `${hardwareCode(board)}
void setup() {
  setupBoard();
  ${board.driver ? 'screen.fillScreen(BG);' : ''}
}

void loop() {
  updateBoard();
${body}  delay(10);
}
`;
}
