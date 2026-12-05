import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const cli = (args) => run('arduino-cli', args, { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });

export async function installedLibraries() {
  const { stdout } = await cli(['lib', 'list', '--json']);
  return (JSON.parse(stdout).installed_libraries || []).map(({ library }) => ({
    name: library.name,
    version: library.version,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export function librarySpec(name, version) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9 ._+()&-]{0,99}$/i.test(name)) {
    throw new Error('Enter the exact Arduino Library Manager name.');
  }
  if (version != null && version !== '' && (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version))) {
    throw new Error('Enter a version such as 1.2.3, or leave it blank for the latest version.');
  }
  return version ? `${name}@${version}` : name.trim();
}

export async function installLibrary(library) {
  await cli(['lib', 'install', '--no-overwrite', library]);
}
