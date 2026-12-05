import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { compileError, withSketchCompiler } from '../server/compile.js';
import { boards } from '../shared/boards.js';
import { eligibleProjects, projectSketch } from '../shared/projects.js';

const cli = execFileSync('arduino-cli', ['version'], { encoding: 'utf8' }).trim();
const cores = JSON.parse(execFileSync('arduino-cli', ['core', 'list', '--json'], { encoding: 'utf8' }));
const esp32 = cores.platforms?.find((platform) => platform.id === 'esp32:esp32');
const reportFile = new URL('../docs/compile-matrix.md', import.meta.url);
const results = [];

for (const board of boards) {
  await withSketchCompiler(async (compile) => {
    for (const project of eligibleProjects(board)) {
      let result;
      try {
        const image = await compile(board, await projectSketch(board, project.id, (url) => readFile(url, 'utf8')));
        result = { bytes: image.byteLength };
      } catch (error) {
        result = { error: compileError(error) };
      }
      results.push({ board, project, ...result });
      console.log(`${result.error ? 'FAIL' : 'PASS'} ${board.id}/${project.id}${result.error ? '\n' + result.error : ` (${result.bytes} bytes)`}`);
    }
  });
}

const failed = results.filter(({ error }) => error);
await writeFile(reportFile, [
  '# Starter project compile matrix',
  '',
  `**${results.length - failed.length}/${results.length} passed.** Run \`npm run compile:matrix\` to regenerate.`,
  '',
  `- ${cli}`,
  `- Espressif Arduino core: ${esp32?.installed_version || 'unknown'}`,
  '- A pass means Arduino CLI produced a merged binary. It does not verify gameplay, screen refresh or USB flashing on hardware.',
  '',
  '| Board | Project | Result | Merged bytes |',
  '| --- | --- | --- | ---: |',
  ...results.map(({ board, project, bytes, error }) => `| ${board.name} | ${project.name} | ${error ? 'FAIL' : 'PASS'} | ${bytes ?? '—'} |`),
  ...failed.flatMap(({ board, project, error }) => ['', `## ${board.name}: ${project.name}`, '', '```text', error, '```']),
  '',
].join('\n'));
console.log(`${results.length - failed.length}/${results.length} passed. Report: docs/compile-matrix.md`);
if (failed.length) process.exitCode = 1;
