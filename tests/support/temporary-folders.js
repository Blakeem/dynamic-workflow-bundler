import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** @type {string[]} */
const temporaryFolders = [];

/** @returns {Promise<string>} A new folder that removeTemporaryFolders removes. */
export async function makeTemporaryFolder() {
  const folder = await mkdtemp(join(tmpdir(), 'dwfb-command-'));
  temporaryFolders.push(folder);
  return folder;
}

/** Removes each folder that makeTemporaryFolder made. A test file that makes one passes this function to `after`. */
export async function removeTemporaryFolders() {
  for (const folder of temporaryFolders) await rm(folder, { recursive: true, force: true });
}
