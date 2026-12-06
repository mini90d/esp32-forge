import { boardById } from '../shared/boards.js';

const key = 'esp32-forge-projects-v1';

export function parseProject(value) {
  if (value?.version !== 1 || typeof value.name !== 'string' || !value.name.trim() ||
      !boardById(value.boardId) || typeof value.code !== 'string' || value.code.length > 128_000 ||
      (value.blocks != null && (typeof value.blocks !== 'object' || Array.isArray(value.blocks)))) {
    throw new Error('Not a valid ESP32 Forge project.');
  }
  return { version: 1, name: value.name.trim().slice(0, 80), boardId: value.boardId, code: value.code, blocks: value.blocks ?? null };
}

export function projectStore(storage = globalThis.localStorage) {
  function list() {
    const saved = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved : [];
  }
  return {
    list,
    save(value, id = crypto.randomUUID()) {
      const entry = { ...parseProject(value), id, updatedAt: Date.now() };
      storage.setItem(key, JSON.stringify([entry, ...list().filter((previous) => previous.id !== id)]));
      return entry;
    },
    remove(id) { storage.setItem(key, JSON.stringify(list().filter((entry) => entry.id !== id))); },
  };
}
