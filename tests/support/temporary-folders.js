import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** @type {string[]} */
const temporaryFolders = [];

/**
 * @param {string} [prefix] The start of the folder's name, which names the test files that made it.
 *   The default names the command test files.
 * @returns {Promise<string>} A new folder that removeTemporaryFolders removes.
 */
export async function makeTemporaryFolder(prefix = 'dwfb-command-') {
  const folder = await mkdtemp(join(tmpdir(), prefix));
  temporaryFolders.push(folder);
  return folder;
}

/** Removes each folder that makeTemporaryFolder made. A test file that makes one passes this function to `after`. */
export async function removeTemporaryFolders() {
  for (const folder of temporaryFolders) await rm(folder, { recursive: true, force: true });
}
