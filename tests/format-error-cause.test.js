import assert from 'node:assert/strict';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join, parse } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatDisplayPath } from '../src/display-path.js';
import { formatErrorCause } from '../src/format-error-cause.js';
import { formatRealDisplayPath } from '../src/real-path.js';

const THIS_FILE = fileURLToPath(import.meta.url);

describe('formatErrorCause', () => {
  it('names an absolute path and a file URL on disk relative to the working directory, and drops the closing period', async () => {
    const displayPath = await formatRealDisplayPath(THIS_FILE);

    assert.equal(await formatErrorCause(new Error(`Cannot read '${THIS_FILE}'.`)), `Cannot read '${displayPath}'`);
    assert.equal(await formatErrorCause(new Error(`Cannot read ${pathToFileURL(THIS_FILE).href}, twice`)), `Cannot read ${displayPath}, twice`);
  });

  it('names a path by its spelling when its real path is on the drive of the working directory and the real path of the working directory is on another drive', async (context) => {
    const workRoot = parse(process.cwd()).root;
    const otherRoot = workRoot.toUpperCase().startsWith('C:') ? 'D:\\' : 'C:\\';
    const realWorkFolder = join(otherRoot, 'real-work');
    const realFile = join(workRoot, 'outside', basename(THIS_FILE));

    if (process.platform !== 'win32') return context.skip('only Windows paths have drives');
    // The named imports in real-path.js and format-error-cause.js read the builtin's export object only after a sync.
    context.mock.method(fsPromises, 'realpath', async (path) => {
      if (path === process.cwd()) return realWorkFolder;
      if (path === THIS_FILE) return realFile;
      return path;
    });
    syncBuiltinESMExports();

    try {
      assert.equal(await formatErrorCause(new Error(`Cannot read '${THIS_FILE}'.`)), `Cannot read '${formatDisplayPath(THIS_FILE)}'`);
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });

  it('names a path as formatDisplayPath does when only the real path of the working directory cannot be read', async (context) => {
    const accessError = Object.assign(new Error('denied'), { code: 'EACCES', syscall: 'realpath', path: process.cwd() });
    const readRealPath = fsPromises.realpath;

    context.mock.method(fsPromises, 'realpath', async (path) => {
      if (path === process.cwd()) throw accessError;
      return readRealPath(path);
    });
    syncBuiltinESMExports();

    try {
      assert.equal(await formatErrorCause(new Error(`Cannot read '${THIS_FILE}'.`)), `Cannot read '${formatDisplayPath(THIS_FILE)}'`);
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });

  it('keeps text that looks like a path and names no place on disk', async () => {
    assert.equal(await formatErrorCause('No match for /^a/'), 'No match for /^a/');
  });

  it('gives a fixed cause for a value with no text', async () => {
    const textless = 'Its code threw a value that has no text';

    assert.equal(await formatErrorCause(new Error('')), textless);
    assert.equal(await formatErrorCause(Object.create(null)), textless);
    assert.equal(await formatErrorCause(' '), textless);
  });
});
