import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises, { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join, parse, sep } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatDisplayPath } from '../src/display-path.js';
import { formatErrorCause } from '../src/format-error-cause.js';
import { formatRealDisplayPath } from '../src/real-path.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';

const THIS_FILE = fileURLToPath(import.meta.url);

after(removeTemporaryFolders);

describe('formatErrorCause with an unquoted path that holds a space', () => {
  let folder = '';
  let displayFolder = '';

  before(async () => {
    folder = await makeTemporaryFolder('dwfb-error-cause-');
    displayFolder = await formatRealDisplayPath(folder);
    await mkdir(join(folder, 'my dir', 'deep dir'), { recursive: true });
    await writeFile(join(folder, 'my dir', 'a file.txt'), '');
    await writeFile(join(folder, 'my dir', 'b.txt'), '');
  });

  it('names an existing file, folder and file name with a space by the entire path, and keeps the prose and punctuation after it', async () => {
    assert.equal(await formatErrorCause(`Invalid file ${join(folder, 'my dir', 'b.txt')}`), `Invalid file ${displayFolder}/my dir/b.txt`);
    assert.equal(await formatErrorCause(`Cannot read ${join(folder, 'my dir', 'a file.txt')}, twice in a/b.`), `Cannot read ${displayFolder}/my dir/a file.txt, twice in a/b`);
    assert.equal(await formatErrorCause(`Cannot read ${join(folder, 'my dir', 'deep dir')} or /(/`), `Cannot read ${displayFolder}/my dir/deep dir or /(/`);
    assert.equal(await formatErrorCause(`Cannot scan ${join(folder, 'my dir')}${sep} now`), `Cannot scan ${displayFolder}/my dir now`);
  });

  it('ends a missing file at the first white space after its deepest existing folder', async () => {
    assert.equal(await formatErrorCause(`No token file at ${join(folder, 'my dir', 'missing.txt')}, so log in`), `No token file at ${displayFolder}/my dir/missing.txt, so log in`);
    assert.equal(await formatErrorCause(`No file ${join(folder, 'my dir', 'missing', 'x.txt')} here`), `No file ${displayFolder}/my dir/missing/x.txt here`);
  });

  it('names a missing file in its folder when a link beside the folder has the start of its name', async () => {
    await mkdir(join(folder, 'elsewhere', 'deep'), { recursive: true });
    await symlink(join(folder, 'elsewhere', 'deep'), join(folder, 'my'), 'junction');

    assert.equal(await formatErrorCause(`No file ${join(folder, 'my dir', 'missing.txt')}`), `No file ${displayFolder}/my dir/missing.txt`);
  });

  it('names an existing folder directly under the root by its entire path', async (context) => {
    const { root } = parse(folder);
    const name = (await readdir(root)).find((entry) => /^\w+ [\w ]+$/.test(entry) && fs.existsSync(join(root, entry)));

    if (name === undefined) return context.skip('the root holds no name with a space');
    assert.equal(await formatErrorCause(`Cannot scan ${join(root, name)} now`), `Cannot scan ${await formatRealDisplayPath(join(root, name))} now`);
  });

  it('reads the disk for the ends of a name only up to the longest name', async (context) => {
    const readExistence = context.mock.method(fs, 'existsSync');
    syncBuiltinESMExports();

    try {
      assert.equal(await formatErrorCause(`Cannot read ${join(folder, 'my dir', 'b.txt')}${' word'.repeat(2000)}`), `Cannot read ${displayFolder}/my dir/b.txt${' word'.repeat(2000)}`);
      assert.ok(readExistence.mock.callCount() < 100, `${readExistence.mock.callCount()} reads`);
      await formatErrorCause('Unexpected token // no host/no share');
      assert.ok(readExistence.mock.calls.every(({ arguments: [path] }) => !String(path).includes('no host')));
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });

  it('names each of two paths on one line, one after a quoted path too', async () => {
    const first = join(folder, 'my dir', 'b.txt');
    const second = join(folder, 'my dir', 'missing.txt');

    assert.equal(await formatErrorCause(`Cannot copy ${first} to ${second}`), `Cannot copy ${displayFolder}/my dir/b.txt to ${displayFolder}/my dir/missing.txt`);
    assert.equal(await formatErrorCause(`Cannot copy ${second} to '${first}' or ${first}\n${first}`), `Cannot copy ${displayFolder}/my dir/missing.txt to '${displayFolder}/my dir/b.txt' or ${displayFolder}/my dir/b.txt\n${displayFolder}/my dir/b.txt`);
  });

  it('reads a link whose name holds a backslash and a space to the end of its name', async (context) => {
    if (process.platform === 'win32') return context.skip('a backslash separates the folders of a Windows path');
    const link = join(folder, 'my dir', 'c\\d link');

    // Only a link shows where the name ends, since the message keeps the text after a name that ends too soon.
    await symlink(join(folder, 'my dir', 'b.txt'), link);
    assert.equal(await formatErrorCause(`Cannot read ${link} now`), `Cannot read ${displayFolder}/my dir/b.txt now`);
  });

  it('reads a path with a Windows long path prefix or a slash before its drive', async (context) => {
    if (process.platform !== 'win32') return context.skip('only Windows has long path prefixes and drives');
    const file = join(folder, 'my dir', 'b.txt');

    assert.equal(await formatErrorCause(`Invalid file \\\\?\\${file} here`), `Invalid file ${displayFolder}/my dir/b.txt here`);
    assert.equal(await formatErrorCause(`Invalid file /${file.replaceAll('\\', '/')} here`), `Invalid file ${displayFolder}/my dir/b.txt here`);
  });
});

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
