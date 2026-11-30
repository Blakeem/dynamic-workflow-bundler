import assert from 'node:assert/strict';
import fsPromises, { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatDisplayPath } from '../src/display-path.js';
import { findRealPath, formatRealDisplayPath, formatSpelledDisplayPath } from '../src/real-path.js';
import { readShortPath } from './support/read-short-path.js';

const folder = await realpath(await mkdtemp(join(tmpdir(), 'dwfb-real-path-')));
after(() => rm(folder, { recursive: true, force: true }));

describe('findRealPath', () => {
  it('gives the real path of a file reached through a link', async () => {
    await mkdir(join(folder, 'real'));
    await writeFile(join(folder, 'real', 'a.js'), '');
    await symlink(join(folder, 'real'), join(folder, 'link'), 'junction');

    assert.equal(await findRealPath(join(folder, 'link', 'a.js')), join(folder, 'real', 'a.js'));
  });

  it('joins the real path of the nearest existing folder with the rest of a path that does not exist yet', async () => {
    await mkdir(join(folder, 'dist'));
    await symlink(join(folder, 'dist'), join(folder, 'linked'), 'junction');

    assert.equal(await findRealPath(join(folder, 'linked', 'new', 'out.js')), join(folder, 'dist', 'new', 'out.js'));
    assert.equal(await findRealPath(join(folder, 'dist')), join(folder, 'dist'));
  });
});

describe('formatRealDisplayPath', () => {
  it('names a path relative to the real path of the working directory, and keeps the spelling of its last name', async () => {
    const workFolder = process.cwd();
    await mkdir(join(folder, 'source'));
    await symlink(join(folder, 'source'), join(folder, 'source-link'), 'junction');

    process.chdir(join(folder, 'source-link'));
    try {
      assert.equal(await formatRealDisplayPath(join(folder, 'source', 'a.js')), 'a.js');
      assert.equal(await formatRealDisplayPath(join('new', 'out.js')), 'new/out.js');
      assert.equal(await formatRealDisplayPath(join(folder, 'source')), '.');
      assert.equal(await formatRealDisplayPath(join(folder, 'source-link')), '../source-link');
      // On POSIX the working directory's name is its real path, so only a link below it tells the two bases apart.
      process.chdir(folder);
      assert.equal(await formatRealDisplayPath(join('source-link', 'new', 'out.js')), 'source/new/out.js');
    } finally {
      process.chdir(workFolder);
    }
  });

  it('names a path whose real folder is on another drive as the working directory reaches it', async (context) => {
    const workFolder = process.cwd();
    const otherDriveFolder = fileURLToPath(new URL('./fixtures/', import.meta.url));
    if (parse(otherDriveFolder).root.toLowerCase() === parse(folder).root.toLowerCase()) {
      return context.skip('the fixtures sit on the drive of the temporary folder');
    }
    await symlink(otherDriveFolder, join(folder, 'other-drive'), 'junction');

    process.chdir(folder);
    try {
      assert.equal(await formatRealDisplayPath(join('other-drive', 'out.js')), 'other-drive/out.js');
    } finally {
      process.chdir(workFolder);
    }
  });
});

describe('formatSpelledDisplayPath', () => {
  it('names a path under the real path of a working directory reached through a link from there, and keeps the spelling of a link below it', async () => {
    const workFolder = process.cwd();
    await mkdir(join(folder, 'spelled'));
    await mkdir(join(folder, 'spelled-target'));
    await mkdir(join(folder, 'links'));
    // The link sits one folder deeper than its target, so a path from the link's folder differs from one from the target.
    await symlink(join(folder, 'spelled'), join(folder, 'links', 'spelled-link'), 'junction');
    await symlink(join(folder, 'spelled-target'), join(folder, 'spelled', 'below'), 'junction');

    process.chdir(join(folder, 'links', 'spelled-link'));
    try {
      assert.equal(await formatSpelledDisplayPath(join(folder, 'spelled', 'new', 'a.js')), 'new/a.js');
      assert.equal(await formatSpelledDisplayPath(join(folder, 'spelled', 'below', 'a.js')), 'below/a.js');
      assert.equal(await formatSpelledDisplayPath(join('new', 'a.js')), 'new/a.js');
      assert.equal(await formatSpelledDisplayPath(join(folder, 'spelled')), '.');
      assert.equal(await formatSpelledDisplayPath(join(folder, 'spelled', '..cache', 'a.js')), '..cache/a.js');
      // spelled-target starts with the name of the working directory's real folder and sits beside it.
      assert.equal(await formatSpelledDisplayPath(join(folder, 'spelled-target', 'a.js')), formatDisplayPath(join(folder, 'spelled-target', 'a.js')));
      assert.equal(await formatSpelledDisplayPath(folder), formatDisplayPath(folder));
    } finally {
      process.chdir(workFolder);
    }
  });

  it('names a path under the real path of a working directory named by a Windows short name from there', async (context) => {
    const workFolder = process.cwd();
    const longFolder = join(folder, 'folder-with-a-long-name');
    await mkdir(longFolder);
    const shortFolder = readShortPath(longFolder);
    if (shortFolder === '' || shortFolder.toLowerCase() === longFolder.toLowerCase()) return context.skip('this volume has no short names');

    process.chdir(shortFolder);
    try {
      assert.equal(await formatSpelledDisplayPath(join(longFolder, 'new', 'a.js')), 'new/a.js');
      assert.equal(await formatSpelledDisplayPath(join(shortFolder, 'new', 'a.js')), 'new/a.js');
    } finally {
      process.chdir(workFolder);
    }
  });

  it('names a path as formatDisplayPath does when the real path of the working directory cannot be read', async (context) => {
    const path = join(folder, 'unread', 'a.js');
    const accessError = Object.assign(new Error('denied'), { code: 'EACCES', syscall: 'realpath', path: process.cwd() });
    // The named import in real-path.js reads the builtin's export object only after a sync.
    const failingRealpath = context.mock.method(fsPromises, 'realpath', async () => { throw accessError; });
    syncBuiltinESMExports();

    try {
      assert.equal(await formatSpelledDisplayPath(path), formatDisplayPath(path));
      assert.equal(failingRealpath.mock.callCount(), 1);
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
});
