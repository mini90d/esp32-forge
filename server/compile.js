import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function withSketchCompiler(work) {
  const workspace = await mkdtemp(join(tmpdir(), 'esp32-forge-'));
  const sketch = join(workspace, 'ForgeSketch');
  const output = join(workspace, 'output');
  try {
    await mkdir(sketch);
    return await work(async (board, code) => {
      await rm(output, { recursive: true, force: true });
      await writeFile(join(sketch, 'ForgeSketch.ino'), code);
      await run('arduino-cli', [
        'compile', '--fqbn', board.fqbn, '--jobs', '2', '--build-path', join(workspace, 'build'),
        '--output-dir', output, sketch,
      ], { timeout: 300_000, maxBuffer: 2 * 1024 * 1024 });
      const image = (await readdir(output)).find((name) => name.endsWith('.merged.bin'));
      if (!image) throw new Error('Arduino CLI did not produce a merged ESP32 image.');
      return await readFile(join(output, image));
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

export function compileSketch(board, code) {
  return withSketchCompiler((compile) => compile(board, code));
}

export function compileError(error) {
  if (error.code === 'ENOENT') return 'Arduino CLI is not installed or is not on PATH.';
  if (error.killed) return 'Compilation timed out.';
  return (error.stderr?.trim() || error.message).slice(-8_000);
}
