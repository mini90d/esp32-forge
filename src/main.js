import './style.css';
import { boards, boardById, boardsForChip, chipForBoard, pinMap } from '../shared/boards.js';
import { eligibleProjects, projectSketch } from '../shared/projects.js';
import { createWorkspace, generateSketch, resizeWorkspace, restoreBlocks, saveBlocks, validateBlocks } from './blocks.js';
import { flashFirmware, identifyChip, openMonitor, parseAddress } from './serial.js';
import { askAI, providers, suggestedCode } from './ai.js';
import { parseProject, projectStore } from './project-store.js';
import { serialPlotter } from './plotter.js';

const $ = (id) => document.getElementById(id);
const boardSelect = $('board');
const projectSelect = $('project');
const editor = $('code');
const status = $('status');
const terminal = $('terminal');
const progress = $('progress');
const hasSerial = Boolean(navigator.serial);
const saved = $('saved-project');
const store = projectStore();
const plotter = serialPlotter($('plot'), $('plot-legend'));
const currentBoard = () => boardById(boardSelect.value);
const report = (message) => { status.textContent = message; };
const loadText = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load the starter project source.');
  return response.text();
};
let selectedFile;
let workspace;
let pendingBlocks = null;
let codeEditor;
let activeProjectId;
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
  $('flash-project').disabled = busy || !hasSerial;
  $('detect-board').disabled = busy || !hasSerial;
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
      restoreBlocks(workspace, pendingBlocks);
      pendingBlocks = null;
      new ResizeObserver(() => resizeWorkspace(workspace)).observe($('block-editor'));
    }
    resizeWorkspace(workspace);
  }
}

function setEditor(sketch) {
  editor.value = sketch;
  codeEditor?.set(sketch);
}

function replaceSketch(sketch) {
  if (editor.value !== sketch && !confirm('Replace the current sketch in the editor?')) return false;
  setEditor(sketch);
  toggleEditor(false);
  return true;
}

function updateProjects() {
  const board = currentBoard();
  $('board-notes').textContent = `${board.screen ? board.screen + '. ' : ''}${board.notes}`;
  $('pin-map').textContent = pinMap(board);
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

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function projectSnapshot() {
  return parseProject({
    version: 1, name: $('project-name').value, boardId: currentBoard().id,
    code: editor.value, blocks: workspace ? saveBlocks(workspace) : pendingBlocks,
  });
}

function refreshSaved(id = activeProjectId) {
  saved.replaceChildren(new Option('Choose a project', ''), ...store.list().map((entry) => new Option(entry.name, entry.id)));
  if (id) saved.value = id;
  $('restore-project').disabled = $('delete-project').disabled = !saved.value;
}

function loadSaved(value) {
  const project = parseProject(value);
  validateBlocks(project.blocks);
  boardSelect.value = project.boardId;
  updateProjects();
  $('project-name').value = project.name;
  setEditor(project.code);
  if (workspace) restoreBlocks(workspace, project.blocks);
  else pendingBlocks = project.blocks;
  toggleEditor(false);
}

function projectAction(operation) {
  return async () => {
    try { await operation(); }
    catch (error) { report(error.message); }
  };
}

function flashSettings(board) {
  const eraseAll = $('erase-flash').checked;
  if (eraseAll && !confirm('Erase ALL flash contents, including settings and saved data, before writing?')) return null;
  return { verify: $('verify-flash').checked, eraseAll, expectedChip: board && chipForBoard(board) };
}

async function choosePort() {
  if (port) {
    const available = await navigator.serial.getPorts();
    if (available.includes(port)) return port;
  }
  port = await navigator.serial.requestPort();
  return port;
}

async function flash(device, data, address, settings) {
  await monitor?.stop();
  report('Flashing… do not unplug your board.');
  progress.value = 0;
  progress.hidden = false;
  try {
    await flashFirmware(device, data, address, appendTerminal, (value) => {
      progress.value = value;
      if (value === 100 && settings.verify) report('Verifying firmware against flash memory…');
    }, settings);
    progress.value = 100;
    $('erase-flash').checked = false;
    report(`Flash complete${settings.verify ? ' and verified' : ''}. If the sketch does not start, press RESET once.`);
  } catch (error) {
    progress.hidden = true;
    throw new Error(`Flash failed: ${error.message}\nIf your board needs bootloader mode, see its board notes or the README.`);
  }
}

async function updateLibraries(keepStatus = false) {
  const libraryStatus = $('library-status');
  if (!keepStatus) libraryStatus.textContent = 'Reading installed libraries…';
  try {
    const response = await fetch('/api/libraries');
    const libraries = await response.json();
    if (!response.ok) throw Error(libraries.error || `HTTP ${response.status}`);
    $('library-list').replaceChildren(...libraries.map(({ name, version }) => {
      const item = document.createElement('li');
      item.textContent = `${name} · ${version}`;
      return item;
    }));
    if (!keepStatus) libraryStatus.textContent = `${libraries.length} installed.`;
  } catch (error) {
    libraryStatus.textContent = `Could not list libraries: ${error.message}`;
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
refreshSaved();
import('./editor.js').then(({ mountEditor }) => {
  $('monaco').hidden = false;
  codeEditor = mountEditor($('monaco'), editor);
  editor.hidden = true;
}).catch(() => { $('monaco').hidden = true; });

boardSelect.onchange = updateProjects;
projectSelect.onchange = updateProjectNotes;
$('load-project').onclick = async () => {
  try {
    if (replaceSketch(await projectSketch(currentBoard(), projectSelect.value, loadText))) report('Project loaded. Build it or make it your own.');
  } catch (error) { report(error.message); }
};
$('flash-project').onclick = () => exclusive(async () => {
  const board = currentBoard(), project = projectSelect.value;
  const settings = flashSettings(board);
  if (!settings) return;
  const device = await choosePort();
  const sketch = await projectSketch(board, project, loadText);
  await flash(device, await build(board, sketch), 0, settings);
});
$('detect-board').onclick = () => exclusive(async () => {
  const device = await choosePort();
  await monitor?.stop();
  report('Reading the USB chip. This briefly resets the board.');
  const { chip, description } = await identifyChip(device, appendTerminal);
  const candidates = boardsForChip(chip);
  if (candidates.length === 1) {
    boardSelect.value = candidates[0].id;
    updateProjects();
    report(`Detected ${description}. Selected the matching Forge profile: ${currentBoard().name}. Confirm the exact model before flashing.`);
  } else if (candidates.length) {
    report(`Detected ${description}. ${candidates.length} profiles share this chip; choose your board by model.`);
  } else {
    report(`Detected ${description}. Forge has no starter profile for ${chip}.`);
  }
});
$('saved-project').onchange = () => {
  $('restore-project').disabled = $('delete-project').disabled = !saved.value;
};
function saveProject(copy) {
  const entry = store.save(projectSnapshot(), copy ? undefined : activeProjectId);
  activeProjectId = entry.id;
  refreshSaved();
  report(`Saved “${entry.name}” in this browser.`);
}
$('save-project').onclick = projectAction(() => saveProject(false));
$('save-copy').onclick = projectAction(() => saveProject(true));
$('restore-project').onclick = projectAction(() => {
  const entry = store.list().find(({ id }) => id === saved.value);
  if (!entry || !confirm('Replace the current sketch and blocks with this saved project?')) return;
  loadSaved(entry);
  activeProjectId = entry.id;
  report(`Opened “${entry.name}”.`);
});
$('delete-project').onclick = projectAction(() => {
  const entry = store.list().find(({ id }) => id === saved.value);
  if (!entry || !confirm(`Delete “${entry.name}” from this browser?`)) return;
  store.remove(entry.id);
  if (activeProjectId === entry.id) activeProjectId = undefined;
  refreshSaved();
  report('Saved project deleted. The editor was not changed.');
});
$('export-project').onclick = projectAction(() => {
  const project = projectSnapshot();
  const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'esp32-forge';
  download(`${slug}.forge.json`, JSON.stringify(project, null, 2), 'application/json');
  report('Project exported.');
});
$('import-project').onchange = projectAction(async () => {
  const input = $('import-project');
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) throw Error('Project file is too large (limit 2 MB).');
  const project = parseProject(JSON.parse(await file.text()));
  if (!confirm(`Import “${project.name}” and replace the current sketch and blocks?`)) return;
  loadSaved(project);
  const entry = store.save(project);
  activeProjectId = entry.id;
  refreshSaved();
  report(`Imported “${entry.name}”.`);
});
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
  const settings = flashSettings();
  if (!settings) return;
  const device = await choosePort();
  await flash(device, new Uint8Array(await file.arrayBuffer()), address, settings);
});
$('build').onclick = () => exclusive(async () => {
  const board = currentBoard();
  download(`${board.id}-merged.bin`, await build(board, editor.value), 'application/octet-stream');
  report('Build complete. Downloaded the merged firmware (address 0x0).');
});
$('build-flash').onclick = () => exclusive(async () => {
  const board = currentBoard();
  const code = editor.value;
  const settings = flashSettings(board);
  if (!settings) return;
  const device = await choosePort();
  await flash(device, await build(board, code), 0, settings);
});
$('monitor').onclick = () => exclusive(async () => {
  if (monitor) {
    await monitor.stop();
    return;
  }
  const baud = Number($('baud').value);
  if (!Number.isInteger(baud) || baud < 1) throw new Error('Enter a positive baud rate.');
  const device = await choosePort();
  monitor = await openMonitor(device, baud, (data) => { appendTerminal(data); plotter.push(data); }, (error) => {
    monitor = undefined;
    appendTerminal(`\n[${error ? error.message : 'Monitor disconnected'}]\n`);
    syncControls();
  });
  appendTerminal(`\n[Connected at ${baud} baud]\n`);
});
$('clear').onclick = () => { terminal.textContent = ''; plotter.clear(); };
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
$('libraries').ontoggle = () => { if ($('libraries').open) updateLibraries(); };
$('refresh-libraries').onclick = () => updateLibraries();
$('install-library').onsubmit = async (event) => {
  event.preventDefault();
  const name = $('library-name').value.trim(), version = $('library-version').value.trim();
  if (!confirm(`Install “${name}” from Arduino Library Manager on this computer?`)) return;
  const button = $('library-install'), libraryStatus = $('library-status');
  button.disabled = true;
  libraryStatus.textContent = `Installing ${name}…`;
  try {
    const response = await fetch('/api/libraries', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, version }),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || `HTTP ${response.status}`);
    libraryStatus.textContent = `Installed ${result.installed}.`;
    await updateLibraries(true);
  } catch (error) {
    libraryStatus.textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
