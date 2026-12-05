import './style.css';
import { boards, boardById } from '../shared/boards.js';
import { eligibleProjects, projectSketch } from '../shared/projects.js';
import { createWorkspace, generateSketch, resizeWorkspace } from './blocks.js';
import { flashFirmware, openMonitor, parseAddress } from './serial.js';
import { askAI, providers, suggestedCode } from './ai.js';

const $ = (id) => document.getElementById(id);
const boardSelect = $('board');
const projectSelect = $('project');
const editor = $('code');
const status = $('status');
const terminal = $('terminal');
const progress = $('progress');
const hasSerial = Boolean(navigator.serial);
const currentBoard = () => boardById(boardSelect.value);
const report = (message) => { status.textContent = message; };
let selectedFile;
let workspace;
let port;
let monitor;
let busy = false;
let aiSketch = '';

function appendTerminal(text) {
  terminal.textContent = (terminal.textContent + text).slice(-24_000);
  terminal.scrollTop = terminal.scrollHeight;
}

function syncControls() {
  $('build').disabled = busy;
  $('build-flash').disabled = busy || !hasSerial;
  $('flash-file').disabled = busy || !hasSerial || !selectedFile;
  $('monitor').disabled = busy || !hasSerial;
  $('monitor').textContent = monitor ? 'Disconnect' : 'Connect';
  $('send').disabled = busy || !monitor;
  $('baud').disabled = Boolean(monitor) || busy;
}

function selectFile(file) {
  if (!file) return;
  if (!/\.bin$/i.test(file.name) || !file.size) {
    report('Choose a non-empty .bin firmware file.');
    return;
  }
  selectedFile = file;
  $('file-name').textContent = file.name;
  syncControls();
}

function toggleEditor(blocks) {
  $('show-code').setAttribute('aria-pressed', String(!blocks));
  $('show-blocks').setAttribute('aria-pressed', String(blocks));
  $('code-view').hidden = blocks;
  $('blocks-view').hidden = !blocks;
  if (blocks) {
    if (!workspace) {
      workspace = createWorkspace($('block-editor'));
      new ResizeObserver(() => resizeWorkspace(workspace)).observe($('block-editor'));
    }
    resizeWorkspace(workspace);
  }
}

function replaceSketch(sketch) {
  if (editor.value !== sketch && !confirm('Replace the current sketch in the editor?')) return false;
  editor.value = sketch;
  toggleEditor(false);
  return true;
}

function updateProjects() {
  const board = currentBoard();
  $('board-notes').textContent = `${board.screen ? board.screen + '. ' : ''}${board.notes}`;
  projectSelect.replaceChildren(...eligibleProjects(board).map(({ id, name }) => new Option(name, id)));
  updateProjectNotes();
}

function updateProjectNotes() {
  const project = eligibleProjects(currentBoard()).find(({ id }) => id === projectSelect.value);
  $('project-notes').textContent = project?.description || '';
}

async function exclusive(operation) {
  if (busy) return;
  busy = true;
  syncControls();
  progress.hidden = true;
  try {
    await operation();
  } catch (error) {
    report(error.name === 'NotFoundError' ? 'No USB port selected.' : error.message);
  } finally {
    busy = false;
    syncControls();
  }
}

async function build(board, code) {
  report(`Building for ${board.name}… first builds can take a few minutes.`);
  const response = await fetch('/api/compile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ board: board.id, code }),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(failure.error || `Compiler not available (HTTP ${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

function download(board, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${board.id}-merged.bin`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function choosePort() {
  if (port) {
    const available = await navigator.serial.getPorts();
    if (available.includes(port)) return port;
  }
  port = await navigator.serial.requestPort();
  return port;
}

async function flash(device, data, address) {
  await monitor?.stop();
  report('Flashing… do not unplug your board.');
  progress.value = 0;
  progress.hidden = false;
  try {
    await flashFirmware(device, data, address, appendTerminal, (value) => { progress.value = value; });
    progress.value = 100;
    report('Flash complete. If the sketch does not start, press RESET once.');
  } catch (error) {
    progress.hidden = true;
    throw new Error(`Flash failed: ${error.message}\nIf your board needs bootloader mode, see its board notes or the README.`);
  }
}

const aiStorageKey = () => `esp32-forge-key-${$('provider').value}`;
function readProviderSettings() {
  $('api-key').value = localStorage.getItem(aiStorageKey()) || '';
  $('model').value = providers[$('provider').value].model;
}

boardSelect.replaceChildren(...boards.map(({ id, name }) => new Option(name, id)));
editor.value = 'void setup() {\n  Serial.begin(115200);\n}\n\nvoid loop() {\n  Serial.println("Hello from ESP32 Forge!");\n  delay(1000);\n}\n';
$('serial-support').textContent = hasSerial ? 'Web Serial ready' : 'Use Chrome or Edge for flashing';
updateProjects();
readProviderSettings();
syncControls();

boardSelect.onchange = updateProjects;
projectSelect.onchange = updateProjectNotes;
$('load-project').onclick = () => {
  try {
    if (replaceSketch(projectSketch(currentBoard(), projectSelect.value))) report('Project loaded. Build it or make it your own.');
  } catch (error) { report(error.message); }
};
$('show-code').onclick = () => toggleEditor(false);
$('show-blocks').onclick = () => toggleEditor(true);
$('generate').onclick = () => {
  try {
    if (replaceSketch(generateSketch(currentBoard(), workspace))) report('Blocks converted to Arduino C++.');
  } catch (error) { report(error.message); }
};
$('binary').onchange = (event) => selectFile(event.target.files[0]);
const drop = $('drop-zone');
drop.ondragover = (event) => { event.preventDefault(); drop.classList.add('dragging'); };
drop.ondragleave = () => drop.classList.remove('dragging');
drop.ondrop = (event) => {
  event.preventDefault();
  drop.classList.remove('dragging');
  selectFile(event.dataTransfer.files[0]);
};
$('flash-file').onclick = () => exclusive(async () => {
  const address = parseAddress($('address').value);
  const file = selectedFile;
  const device = await choosePort();
  await flash(device, new Uint8Array(await file.arrayBuffer()), address);
});
$('build').onclick = () => exclusive(async () => {
  const board = currentBoard();
  download(board, await build(board, editor.value));
  report('Build complete. Downloaded the merged firmware (address 0x0).');
});
$('build-flash').onclick = () => exclusive(async () => {
  const board = currentBoard();
  const code = editor.value;
  const device = await choosePort();
  await flash(device, await build(board, code), 0);
});
$('monitor').onclick = () => exclusive(async () => {
  if (monitor) {
    await monitor.stop();
    return;
  }
  const baud = Number($('baud').value);
  if (!Number.isInteger(baud) || baud < 1) throw new Error('Enter a positive baud rate.');
  const device = await choosePort();
  monitor = await openMonitor(device, baud, appendTerminal, (error) => {
    monitor = undefined;
    appendTerminal(`\n[${error ? error.message : 'Monitor disconnected'}]\n`);
    syncControls();
  });
  appendTerminal(`\n[Connected at ${baud} baud]\n`);
});
$('clear').onclick = () => { terminal.textContent = ''; };
$('serial-send').onsubmit = async (event) => {
  event.preventDefault();
  if (!monitor || busy) return;
  const message = $('serial-message');
  try {
    await monitor.send(message.value);
    message.value = '';
  } catch (error) { appendTerminal(`\n[${error.message}]\n`); }
};
navigator.serial?.addEventListener('disconnect', (event) => { if (event.target === port) port = undefined; });
$('provider').onchange = readProviderSettings;
$('api-key').onchange = () => {
  const key = $('api-key').value.trim();
  if (key) localStorage.setItem(aiStorageKey(), key);
  else localStorage.removeItem(aiStorageKey());
};
$('ask-ai').onclick = async () => {
  const output = $('ai-output');
  const key = $('api-key').value.trim();
  const prompt = $('prompt').value.trim();
  const model = $('model').value.trim();
  if (!key || !model || !prompt) {
    output.textContent = 'Enter a key, model and request.';
    return;
  }
  $('ask-ai').disabled = true;
  $('apply-ai').disabled = true;
  output.textContent = 'Waiting for the selected provider…';
  try {
    const answer = await askAI($('provider').value, key, model, currentBoard(), prompt, editor.value);
    output.textContent = answer;
    aiSketch = suggestedCode(answer);
    $('apply-ai').disabled = !aiSketch;
  } catch (error) {
    output.textContent = error.message;
  } finally {
    $('ask-ai').disabled = false;
  }
};
$('apply-ai').onclick = () => replaceSketch(aiSketch);
