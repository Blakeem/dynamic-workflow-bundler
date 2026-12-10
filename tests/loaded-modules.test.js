import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_URL = new URL('../', import.meta.url).href;
const COMMAND = fileURLToPath(new URL('../bin/dwfb.js', import.meta.url));
const PRELOAD_URL = new URL('./support/record-loaded-modules.js', import.meta.url).href;
const COMMAND_MODULE_PATTERN = /^bin\/run-[a-z]+\.js$/;

const folder = await mkdtemp(join(tmpdir(), 'dwfb-loaded-modules-'));
after(async () => {
  await rm(folder, { recursive: true, force: true });
});

let recordCount = 0;

/**
 * Runs the command with a preload that records the modules it loads.
 * @param {string[]} args
 * @returns {Promise<{ status: number | null, files: string[] }>} `files` holds each file module the call loaded,
 *   relative to the repo with forward slashes, such as `bin/dwfb.js` or `node_modules/acorn/...`.
 */
async function runRecordingLoads(args) {
  recordCount += 1;
  const recordFile = join(folder, `loaded-${recordCount}.txt`);
  const env = { ...process.env, RECORD_LOADED_MODULES_FILE: recordFile };
  const { status, stderr } = spawnSync(process.execPath, ['--import', PRELOAD_URL, COMMAND, ...args], { cwd: folder, encoding: 'utf8', env });
  const record = await readFile(recordFile, 'utf8').catch((error) => assert.fail(`dwfb ${args.join(' ')} wrote no record of its modules (${error.code}). Its stderr:\n${stderr}`));
  const urls = record.split('\n').filter((url) => url.startsWith(REPO_URL));
  return { status, files: urls.map((url) => decodeURIComponent(url.slice(REPO_URL.length))) };
}

/**
 * @param {string[]} files
 * @returns {string[]}
 */
function listDependencyFiles(files) {
  return files.filter((file) => file.startsWith('node_modules/'));
}

/**
 * @param {string[]} files
 * @returns {string[]}
 */
function listCommandModules(files) {
  return files.filter((file) => COMMAND_MODULE_PATTERN.test(file));
}

describe('modules a call of dwfb loads', () => {
  it('loads no dependency and no command module for --version, --help and a usage error of the main command', async () => {
    for (const args of [['--version'], ['--help'], [], ['bundle'], ['--version', 'build']]) {
      const { files } = await runRecordingLoads(args);

      assert.ok(files.includes('bin/dwfb.js'), `The record of dwfb ${args.join(' ')} names bin/dwfb.js`);
      assert.deepEqual(listDependencyFiles(files), [], args.join(' '));
      assert.deepEqual(listCommandModules(files), [], args.join(' '));
    }
  });

  it('loads the module of the command it runs alone, and no ajv module for validate of a valid script', async () => {
    await writeFile(join(folder, 'clean.js'), "export const meta = { name: 'p', description: 'd' };\nreturn 1;\n");

    const { status, files } = await runRecordingLoads(['validate', 'clean.js']);

    assert.equal(status, 0);
    assert.deepEqual(listCommandModules(files), ['bin/run-validate.js']);
    assert.deepEqual(files.filter((file) => file.startsWith('node_modules/ajv/')), []);
  });
});
