import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/editor/contrib/find/browser/findController.js';
import 'monaco-editor/languages/definitions/cpp/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

export function mountEditor(container, fallback) {
  globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() };
  const model = monaco.editor.createModel(fallback.value, 'cpp');
  const editor = monaco.editor.create(container, {
    model, theme: 'vs-dark', automaticLayout: true, minimap: { enabled: false },
    scrollBeyondLastLine: false, tabSize: 2, fontSize: 14, ariaLabel: 'Arduino C++ sketch',
  });
  model.onDidChangeContent(() => { fallback.value = model.getValue(); });
  return {
    get: () => model.getValue(),
    set(value) { if (model.getValue() !== value) model.setValue(value); },
    focus: () => editor.focus(),
  };
}
