import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises, { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join, parse, relative, resolve, sep } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatDisplayPath } from '../src/display-path.js';
import { formatErrorCause } from '../src/format-error-cause.js';
import { formatRealDisplayPath } from '../src/real-path.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';

const THIS_FILE = fileURLToPath(import.meta.url);

after(removeTemporaryFolders);

/**
 * @param {string} path Absolute.
 * @returns {boolean} False for a path through a link and for a path whose real path cannot be read.
 */
function isRealPath(path) {
  try {
    return fs.realpathSync(path) === path;
  } catch {
    return false;
  }
}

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
    // formatErrorCause names a link by its target, and formatRealDisplayPath names it by its own name.
    const name = (await readdir(root)).find((entry) => /^\w+ [\w ]+$/.test(entry) && isRealPath(join(root, entry)));

    if (name === undefined) return context.skip('the root holds no name with a space, other than a link');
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

  it('reads a path with the \\\\.\\ prefix as it reads one with the \\\\?\\ prefix', async (context) => {
    if (process.platform !== 'win32') return context.skip('only Windows paths have drives and shares');
    const workFolder = process.cwd();
    const shareFolder = `127.0.0.1\\${folder[0]}$${folder.slice(2)}`;

    // The real path of a link that loops cannot be read, so the name comes from the spelling of the path.
    await symlink(join(folder, 'loop'), join(folder, 'loop'), 'junction');
    process.chdir(folder);
    try {
      for (const prefix of ['\\\\?\\', '\\\\.\\']) {
        assert.equal(await formatErrorCause(`No '${prefix}${folder}\\loop\\x'`), "No 'loop/x'");
        assert.equal(await formatErrorCause(`No '${prefix}${folder.replaceAll('\\', '/')}/loop/x'`), "No 'loop/x'");
      }
    } finally {
      process.chdir(workFolder);
    }

    if (!fs.existsSync(`\\\\${shareFolder}`)) return context.skip('this machine shares no drive as an administrative share');
    for (const prefix of ['\\\\?\\UNC\\', '\\\\.\\UNC\\']) {
      assert.equal(await formatErrorCause(`Cannot read ${prefix}${shareFolder}\\my dir\\b.txt now`), `Cannot read //${shareFolder.replaceAll('\\', '/')}/my dir/b.txt now`);
    }
  });
});

describe('formatErrorCause', () => {
  it('names an absolute path and a file URL on disk relative to the working directory, and drops the closing period', async () => {
    const displayPath = await formatRealDisplayPath(THIS_FILE);

    assert.equal(await formatErrorCause(new Error(`Cannot read '${THIS_FILE}'.`)), `Cannot read '${displayPath}'`);
    assert.equal(await formatErrorCause(new Error(`Cannot read ${pathToFileURL(THIS_FILE).href}, twice`)), `Cannot read ${displayPath}, twice`);
  });

  it('names a Windows path with a slash after its drive as it names one with a backslash', async (context) => {
    if (process.platform !== 'win32') return context.skip('only Windows paths have drives');
    const displayPath = await formatRealDisplayPath(THIS_FILE);
    const slashPath = THIS_FILE.replaceAll('\\', '/');

    assert.equal(await formatErrorCause(`Cannot read '${slashPath}', twice`), `Cannot read '${displayPath}', twice`);
    assert.equal(await formatErrorCause(`Cannot read ${slashPath}, twice`), `Cannot read ${displayPath}, twice`);
    assert.equal(await formatErrorCause(`Cannot find x imported from ${slashPath}`), `Cannot find x imported from ${displayPath}`);
    assert.equal(await formatErrorCause(`Cannot read \\\\?\\${slashPath} or \\\\.\\${slashPath}`), `Cannot read ${displayPath} or ${displayPath}`);
    // The drive letter ends a longer word here, as the last letter of a URL scheme does.
    assert.equal(await formatErrorCause(`Cannot read x${slashPath}`), `Cannot read x${slashPath}`);
  });

  it('names a path that follows a path with a slash after its drive and no place on disk', async () => {
    const displayPath = await formatRealDisplayPath(THIS_FILE);

    // On Windows the first path names no existing folder, and elsewhere it is no absolute path.
    for (const text of ['C:/dwfb-no-folder/a -> ', 'C:/dwfb-no-folder/a,', '\\\\?\\C:/dwfb-no-folder/a,']) {
      assert.equal(await formatErrorCause(`No '${text}${THIS_FILE}'`), `No '${text}${displayPath}'`);
      assert.equal(await formatErrorCause(`No ${text}${THIS_FILE}`), `No ${text}${displayPath}`);
    }
    assert.equal(await formatErrorCause(`No 'C:/dwfb-no-folder/a ${pathToFileURL(THIS_FILE).href}'`), `No 'C:/dwfb-no-folder/a ${displayPath}'`);
  });

  it('names each of two paths in one token when the first has a slash after its drive', async (context) => {
    if (process.platform !== 'win32') return context.skip('only Windows paths have drives');
    const folder = (await makeTemporaryFolder('dwfb-error-cause-')).replaceAll('\\', '/');
    const displayFolder = await formatRealDisplayPath(folder);
    const displayPath = await formatRealDisplayPath(THIS_FILE);
    const slashPath = THIS_FILE.replaceAll('\\', '/');

    for (const second of [THIS_FILE, slashPath, slashPath.slice(2)]) {
      // A path with no drive is on the drive of the working directory.
      if (!/^[A-Za-z]:/.test(second) && parse(process.cwd()).root !== parse(THIS_FILE).root) continue;
      assert.equal(await formatErrorCause(`No '${folder}/missing -> ${second}'`), `No '${displayFolder}/missing -> ${displayPath}'`);
      assert.equal(await formatErrorCause(`No ${folder}/missing;${second}`), `No ${displayFolder}/missing;${displayPath}`);
    }
  });

  it('names a path with a slash after its drive by its entire text when a folder name in it ends with punctuation', async (context) => {
    if (process.platform !== 'win32') return context.skip('only Windows paths have drives');
    const folder = await makeTemporaryFolder('dwfb-error-cause-');
    const displayFolder = await formatRealDisplayPath(folder);
    // The path after the punctuation has no drive and exists on the drive of the working directory, so only the folder
    // check keeps the first path in one piece.
    const [rootFolder] = relative(parse(process.cwd()).root, resolve('tests')).split(sep);
    const file = `${folder}/my dir (x86)/${rootFolder}`;

    await mkdir(file, { recursive: true });
    assert.equal(await formatErrorCause(`No '${file.replaceAll('\\', '/')}'`), `No '${displayFolder}/my dir (x86)/${rootFolder}'`);
    assert.equal(await formatErrorCause(`No ${file.replaceAll('\\', '/')} here`), `No ${displayFolder}/my dir (x86)/${rootFolder} here`);
  });

  it('names a file URL or a path with a drive that touches an existing folder with a slash after its drive', async (context) => {
    if (process.platform !== 'win32') return context.skip('only Windows paths have drives');
    const folder = `${(await makeTemporaryFolder('dwfb-error-cause-')).replaceAll('\\', '/')}/my dir (x86)`;
    const displayFolder = `${await formatRealDisplayPath(parse(folder).dir)}/my dir (x86)`;
    const displayPath = await formatRealDisplayPath(THIS_FILE);
    const slashPath = THIS_FILE.replaceAll('\\', '/');

    await mkdir(folder);
    for (const second of [pathToFileURL(THIS_FILE).href, THIS_FILE, slashPath, `/${slashPath}`, `\\\\?\\${THIS_FILE}`, `\\\\.\\${slashPath}`]) {
      assert.equal(await formatErrorCause(`No '${folder}${second}'`), `No '${displayFolder}${displayPath}'`);
      assert.equal(await formatErrorCause(`No ${folder}${second} here`), `No ${displayFolder}${displayPath} here`);
    }
  });

  it('keeps a Windows path as written on a platform where it names no absolute path', async (context) => {
    if (process.platform === 'win32') return context.skip('a path with a drive is absolute on Windows');

    assert.equal(await formatErrorCause("No C:/a/../b or 'C:/a/../b'"), "No C:/a/../b or 'C:/a/../b'");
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
    assert.equal(await formatErrorCause("No https://x/y or 'https://x/y'"), "No https://x/y or 'https://x/y'");
  });

  it('gives a fixed cause for a value with no text', async () => {
    const textless = 'Its code threw a value that has no text';

    assert.equal(await formatErrorCause(new Error('')), textless);
    assert.equal(await formatErrorCause(Object.create(null)), textless);
    assert.equal(await formatErrorCause(' '), textless);
  });
});
