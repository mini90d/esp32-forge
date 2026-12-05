import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const workspace = mkdtempSync(join(tmpdir(), 'esp32-forge-physics-'));
try {
  const exe = join(workspace, process.platform === 'win32' ? 'billiards.exe' : 'billiards');
  const source = fileURLToPath(new URL('../test/billiards.test.cpp', import.meta.url));
  const compile = spawnSync(process.env.CXX || 'g++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-O2', source, '-o', exe], { stdio: 'inherit' });
  if (compile.error) throw compile.error;
  if (compile.status !== 0) process.exitCode = compile.status || 1;
  else {
    const test = spawnSync(exe, { stdio: 'inherit' });
    if (test.error) throw test.error;
    process.exitCode = test.status ?? 1;
  }
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
