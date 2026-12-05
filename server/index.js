import express from 'express';
import { fileURLToPath } from 'node:url';
import { boardById } from '../shared/boards.js';
import { compileError, compileSketch } from './compile.js';
import { installedLibraries, installLibrary, librarySpec } from './libraries.js';

const app = express();
const port = Number(process.env.PORT || 3001);
let arduinoBusy = false;

app.use('/api', (req, res, next) => {
  const localHost = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.get('host') || '');
  const origin = req.get('origin');
  const localOrigin = !origin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  if (!localHost || !localOrigin || req.get('sec-fetch-site') === 'cross-site') {
    return res.status(403).json({ error: 'The compiler only accepts local requests.' });
  }
  next();
});

app.post('/api/compile', express.json({ limit: '128kb' }), async (req, res) => {
  const board = boardById(req.body?.board);
  const code = req.body?.code;
  if (!board || typeof code !== 'string' || !code.trim()) {
    return res.status(400).json({ error: 'Choose a supported board and enter an Arduino sketch.' });
  }
  if (arduinoBusy) return res.status(429).json({ error: 'Arduino CLI is busy. Try again shortly.' });
  arduinoBusy = true;
  try {
    const image = await compileSketch(board, code);
    res.attachment(`${board.id}-merged.bin`).send(image);
  } catch (error) {
    res.status(422).json({ error: compileError(error) });
  } finally {
    arduinoBusy = false;
  }
});

app.get('/api/libraries', async (req, res) => {
  try { res.json(await installedLibraries()); }
  catch (error) { res.status(500).json({ error: compileError(error) }); }
});

app.post('/api/libraries', express.json({ limit: '4kb' }), async (req, res) => {
  let library;
  try { library = librarySpec(req.body?.name?.trim?.(), req.body?.version?.trim?.()); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  if (arduinoBusy) return res.status(429).json({ error: 'Arduino CLI is busy. Try again shortly.' });
  arduinoBusy = true;
  try {
    await installLibrary(library);
    res.json({ installed: library });
  } catch (error) {
    res.status(422).json({ error: compileError(error) });
  } finally {
    arduinoBusy = false;
  }
});

app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url))));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  res.status(error.status || 500).json({ error: error.status === 413 ? 'Sketch is too large.' : 'Invalid request.' });
});

app.listen(port, '127.0.0.1', () => console.log(`ESP32 Forge: http://127.0.0.1:${port}`));
