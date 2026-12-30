import assert from 'node:assert/strict';
import { chmod, cp, mkdir, readdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { OLD_SCRIPT } from './support/existing-file-texts.js';
import { CONFIG_FIXTURES } from './support/fixture-paths.js';
import { runCommand } from './support/run-command.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';

after(removeTemporaryFolders);

describe('dwfb build with a config file', () => {
  /**
   * Copies the config project fixture into a temporary folder, so that its builds write there.
   * @returns {Promise<string>}
   */
  async function copyProjectFixture() {
    const folder = await makeTemporaryFolder();
    await cp(join(CONFIG_FIXTURES, 'project'), folder, { recursive: true });
    return folder;
  }

  it('builds every workflow of the config file, in order', async () => {
    const folder = await copyProjectFixture();

    const { status, stdout, stderr } = runCommand(['build'], folder);
    const review = await readFile(join(folder, 'dist', 'review.js'), 'utf8');
    const summary = await readFile(join(folder, 'dist', 'summary.js'), 'utf8');

    assert.deepEqual({ status, stderr }, { status: 0, stderr: '' });
    assert.equal(stdout, `Built dist/review.js from 3 source files, ${Buffer.byteLength(review)} bytes.\nBuilt dist/summary.js from 2 source files, ${Buffer.byteLength(summary)} bytes.\n`);
    assert.match(review, /^\/\/ Built by dynamic-workflow-bundler from \.\.\/workflows\/review\/entry\.js\./m);
    assert.doesNotMatch(summary, /Built by dynamic-workflow-bundler/);
  });

  it('finds a script stale after a source edit, names it and maps its first differing line to the edited source line', async () => {
    const folder = await copyProjectFixture();
    runCommand(['build'], folder);
    const fresh = runCommand(['build', '--check'], folder);
    const checklist = join(folder, 'workflows', 'review', 'checklist.md');
    await writeFile(checklist, (await readFile(checklist, 'utf8')).replace('Each message', 'Every message'));
    const built = (await readFile(join(folder, 'dist', 'review.js'), 'utf8')).split('\n');
    const builtLine = built.indexOf('- Each message names its cause.') + 1;

    const stale = runCommand(['build', '--check'], folder);
    const json = runCommand(['build', '--check', '--json'], folder);

    assert.deepEqual(fresh, { status: 0, stdout: 'dist/review.js matches its source.\ndist/summary.js matches its source.\n', stderr: '' });
    assert.equal(stale.status, 1);
    assert.equal(
      stale.stdout,
      `dist/review.js:${builtLine} differs from the script the build gives. The line comes from workflows/review/checklist.md:2. Run dwfb build.\ndist/summary.js matches its source.\n`,
    );
    assert.equal(json.status, 1);
    assert.deepEqual(
      JSON.parse(json.stdout).workflows.map(({ out, status, firstDifference }) => ({ out, status, firstDifference })),
      [
        { out: 'dist/review.js', status: 'stale', firstDifference: { line: builtLine, file: 'workflows/review/checklist.md', sourceLine: 2 } },
        { out: 'dist/summary.js', status: 'fresh', firstDifference: undefined },
      ],
    );
    assert.equal(JSON.parse(json.stdout).ok, false);
    assert.equal(await readFile(join(folder, 'dist', 'review.js'), 'utf8'), built.join('\n'));
  });

  it('reports a missing script and a workflow with a finding, and builds the workflows after the finding', async () => {
    const folder = await copyProjectFixture();
    await writeFile(join(folder, 'workflows', 'review', 'prompts.js'), 'export let reviewPrompt = () => "";\n');

    const checked = runCommand(['build', '--check'], folder);
    const built = runCommand(['build', '--json'], folder);

    assert.equal(checked.status, 1);
    assert.equal(
      checked.stdout,
      `workflows/review/prompts.js:1:1 export-not-constant The module exports a let binding. Export a const, and keep state that changes in an exported object or function.\ndist/summary.js does not exist. Run dwfb build.\n`,
    );
    assert.equal(built.status, 1);
    assert.deepEqual(JSON.parse(built.stdout).workflows.map(({ status }) => status), ['failed', 'written']);
    assert.deepEqual(await readdir(join(folder, 'dist')), ['summary.js']);
  });

  it('names the --config file in the command that rewrites a missing script', async () => {
    const folder = await copyProjectFixture();

    const { status, stdout } = runCommand(['build', '--config', 'dwfb.config.js', '--check'], folder);

    assert.equal(status, 1);
    assert.equal(stdout, 'dist/review.js does not exist. Run dwfb build --config dwfb.config.js.\ndist/summary.js does not exist. Run dwfb build --config dwfb.config.js.\n');
  });

  it('exits 2 and writes nothing when one workflow writes a source of another workflow', async () => {
    const folder = await makeTemporaryFolder();
    const library = 'export const a = 1;\n';
    await mkdir(join(folder, 'w'));
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'w', 'b.js'), "export const meta = { name: 'p', description: 'd' };\nimport { a } from './lib.js';\nreturn a;\n");
    await writeFile(join(folder, 'w', 'lib.js'), library);
    await writeFile(join(folder, 'w', 'a.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'w/b.js', out: 'dist/b.js' }, { entry: 'w/a.js', out: 'w/lib.js' }] };\n");
    const expected = {
      status: 2,
      stdout: '',
      stderr: 'dwfb build: The out file w/lib.js of the workflow whose entry is w/a.js is a source of the workflow whose entry is w/b.js.\n',
    };

    const built = runCommand(['build'], folder);
    const checked = runCommand(['build', '--check'], folder);

    assert.deepEqual(built, expected);
    assert.deepEqual(checked, expected);
    assert.equal(await readFile(join(folder, 'w', 'lib.js'), 'utf8'), library);
    assert.ok(!(await readdir(folder)).includes('dist'));
  });

  it('exits 2 and writes no script when the out of a later workflow is a hand-written file', async () => {
    const folder = await makeTemporaryFolder();
    const notes = '# Notes\n';
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'a.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'b.js'), 'export const meta = { name: "p", description: "d" };\nreturn 2;\n');
    await writeFile(join(folder, 'notes.md'), notes);
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'dist/a.js' }, { entry: 'b.js', out: 'notes.md' }] };\n");

    const built = runCommand(['build'], folder);

    assert.deepEqual(built, {
      status: 2,
      stdout: '',
      stderr: 'dwfb build: The out file notes.md exists and is no script that dwfb build wrote with a banner, so remove the file or name another one.\n',
    });
    assert.ok(!(await readdir(folder)).includes('dist'));
    assert.equal(await readFile(join(folder, 'notes.md'), 'utf8'), notes);
  });

  it('exits 2 and writes nothing when two workflows write one file through a link that the out file is not in yet', async () => {
    const folder = await makeTemporaryFolder();
    await mkdir(join(folder, 'dist'));
    await symlink(join(folder, 'dist'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'a.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'b.js'), 'export const meta = { name: "p", description: "d" };\nreturn 2;\n');
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'dist/out.js' }, { entry: 'b.js', out: 'linked/Out.js' }] };\n");
    const expected = {
      status: 2,
      stdout: '',
      stderr: 'dwfb build: The out file linked/Out.js of the workflow whose entry is b.js names the same file as the out file dist/out.js of the workflow whose entry is a.js where file names ignore letter case.\n',
    };

    const built = runCommand(['build'], folder);
    const checked = runCommand(['build', '--check'], folder);

    assert.deepEqual(built, expected);
    assert.deepEqual(checked, expected);
    assert.deepEqual(await readdir(join(folder, 'dist')), []);
  });

  it('exits 2 and writes nothing when one out is inside another, also through a link', async () => {
    const folder = await makeTemporaryFolder();
    await mkdir(join(folder, 'dist'));
    await symlink(join(folder, 'dist'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'a.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'b.js'), 'export const meta = { name: "p", description: "d" };\nreturn 2;\n');

    for (const [firstOut, secondOut] of [['dist/a/b.js', 'dist/a'], ['dist/a', 'linked/a/b.js']]) {
      await writeFile(join(folder, 'dwfb.config.js'), `export default { workflows: [{ entry: 'a.js', out: '${firstOut}' }, { entry: 'b.js', out: '${secondOut}' }] };\n`);
      assert.deepEqual(runCommand(['build'], folder), {
        status: 2,
        stdout: '',
        stderr: `dwfb build: The out file ${secondOut} of the workflow whose entry is b.js and the out file ${firstOut} of the workflow whose entry is a.js cannot both exist, since the path of one is inside the other.\n`,
      });
    }
    assert.deepEqual(await readdir(join(folder, 'dist')), []);
  });

  it('exits 2 and writes nothing when an out names a scenarios file through a link', async () => {
    const folder = await makeTemporaryFolder();
    const scenarios = "export default [{ name: 'a' }];\n";
    await mkdir(join(folder, 'tests'));
    await symlink(join(folder, 'tests'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'a.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'tests', 's.js'), scenarios);
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'linked/s.js', scenarios: 'tests/s.js' }] };\n");
    const expected = {
      status: 2,
      stdout: '',
      stderr: 'dwfb build: The out file linked/s.js of the workflow whose entry is a.js names the scenarios file tests/s.js of the workflow whose entry is a.js.\n',
    };

    const built = runCommand(['build'], folder);
    const checked = runCommand(['build', '--check'], folder);

    assert.deepEqual(built, expected);
    assert.deepEqual(checked, expected);
    assert.equal(await readFile(join(folder, 'tests', 's.js'), 'utf8'), scenarios);
  });

  it('exits 2 and writes nothing when an out names a scenarios file that is not there yet through a link in another letter case', async () => {
    const folder = await makeTemporaryFolder();
    await mkdir(join(folder, 'tests'));
    await symlink(join(folder, 'tests'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'a.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'linked/S.js', scenarios: 'tests/s.js' }] };\n");
    const expected = {
      status: 2,
      stdout: '',
      stderr: 'dwfb build: The out file linked/S.js of the workflow whose entry is a.js names the scenarios file tests/s.js of the workflow whose entry is a.js where file names ignore letter case.\n',
    };

    const built = runCommand(['build'], folder);
    const checked = runCommand(['build', '--check'], folder);

    assert.deepEqual(built, expected);
    assert.deepEqual(checked, expected);
    assert.deepEqual(await readdir(join(folder, 'tests')), []);
  });

  it('exits 2 and keeps the bytes of the config file when an out names the config file the command read, by any spelling', async () => {
    const folder = await makeTemporaryFolder();
    const configText = "export default { workflows: [{ entry: 'a.js', out: 'c.js' }] };\n";
    const linkConfigText = "export default { workflows: [{ entry: '../a.js', out: '../linked/c.js' }] };\n";
    await mkdir(join(folder, 'conf'));
    await symlink(join(folder, 'conf'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'a.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'c.js'), configText);
    await writeFile(join(folder, 'conf', 'c.js'), linkConfigText);
    const cases = [
      [['build', '--config', 'c.js'], 'dwfb build: Workflow 1 of the config file c.js writes c.js, which names the config file.\n'],
      [['build', '--config', 'conf/c.js'], 'dwfb build: The out file linked/c.js of the workflow whose entry is a.js names the config file conf/c.js, which the write would replace.\n'],
      [['build', '--config', 'conf/c.js', '--check'], 'dwfb build: The out file linked/c.js of the workflow whose entry is a.js names the config file conf/c.js, which the write would replace.\n'],
    ];

    for (const [args, stderr] of cases) assert.deepEqual(runCommand(args, folder), { status: 2, stdout: '', stderr }, args.join(' '));
    assert.equal(await readFile(join(folder, 'c.js'), 'utf8'), configText);
    assert.equal(await readFile(join(folder, 'conf', 'c.js'), 'utf8'), linkConfigText);
  });

  it('names each script written before a failed write, with and without --json, and exits 2', async (context) => {
    if (process.getuid?.() === 0) return context.skip('root writes every folder');
    const folder = await makeTemporaryFolder();
    await mkdir(join(folder, 'first'));
    await mkdir(join(folder, 'second'));
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'a.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'c.js'), 'export const meta = { name: "p", description: "d" };\nreturn 3;\n');
    await writeFile(join(folder, 'b.js'), 'export const meta = { name: "p", description: "d" };\nreturn 2;\n');
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'first/a.js' }, { entry: 'c.js', out: 'first/c.js' }, { entry: 'b.js', out: 'second/b.js' }] };\n");
    await writeFile(join(folder, 'second', 'b.js'), OLD_SCRIPT);
    // Windows refuses a rename over a read-only file, and POSIX refuses to create a file in a folder with no write permission.
    const lockedPath = process.platform === 'win32' ? join(folder, 'second', 'b.js') : join(folder, 'second');
    const cause = process.platform === 'win32' ? '(rename EPERM)' : '(open EACCES)';
    const stderr = `dwfb build: Could not read or write second/b.js ${cause}. Wrote first/a.js, first/c.js before the failure.\n`;
    const resetFirst = async () => {
      await writeFile(join(folder, 'first', 'a.js'), OLD_SCRIPT);
      await writeFile(join(folder, 'first', 'c.js'), OLD_SCRIPT);
    };
    await chmod(lockedPath, process.platform === 'win32' ? 0o444 : 0o555);

    try {
      await resetFirst();
      const plain = runCommand(['build'], folder);
      const plainFirst = [await readFile(join(folder, 'first', 'a.js'), 'utf8'), await readFile(join(folder, 'first', 'c.js'), 'utf8')];
      await resetFirst();
      const json = runCommand(['build', '--json'], folder);
      const jsonFirst = [await readFile(join(folder, 'first', 'a.js'), 'utf8'), await readFile(join(folder, 'first', 'c.js'), 'utf8')];

      assert.equal(plain.status, 2);
      assert.match(plain.stdout, /^Built first\/a\.js from 1 source file, \d+ bytes\.\nBuilt first\/c\.js from 1 source file, \d+ bytes\.\n$/);
      assert.equal(plain.stderr, stderr);
      assert.deepEqual(json, { status: 2, stdout: '', stderr });
      for (const [index, text] of [...plainFirst, ...jsonFirst].entries()) assert.match(text, index % 2 === 0 ? /\nreturn 1;\n/ : /\nreturn 3;\n/);
      assert.equal(await readFile(join(folder, 'second', 'b.js'), 'utf8'), OLD_SCRIPT);
    } finally {
      await chmod(lockedPath, process.platform === 'win32' ? 0o644 : 0o755);
    }
  });

  it('exits 2 for a config file that lists no workflow', async () => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'dwfb.config.js'), 'export default { workflows: [] };\n');
    const expected = { status: 2, stdout: '', stderr: 'dwfb build: The config file dwfb.config.js lists no workflow.\n' };

    assert.deepEqual(runCommand(['build', '--check'], folder), expected);
    assert.deepEqual(runCommand(['build', '--json'], folder), expected);
  });

  it('builds the workflow of a named entry, and lets --no-banner win over the config file', async () => {
    const folder = await copyProjectFixture();

    const { status, stdout } = runCommand(['build', join('workflows', 'review', 'entry.js'), '--no-banner'], folder);

    assert.equal(status, 0);
    assert.match(stdout, /^Built dist\/review\.js from 3 source files/);
    assert.deepEqual(await readdir(join(folder, 'dist')), ['review.js']);
    assert.doesNotMatch(await readFile(join(folder, 'dist', 'review.js'), 'utf8'), /Built by dynamic-workflow-bundler/);
  });

  it('reads the config file that --config names, with paths relative to its folder', async () => {
    const folder = await copyProjectFixture();
    await mkdir(join(folder, 'elsewhere'));

    const { status, stderr } = runCommand(['build', '--config', join('..', 'dwfb.config.js')], join(folder, 'elsewhere'));

    assert.deepEqual({ status, stderr }, { status: 0, stderr: '' });
    assert.deepEqual((await readdir(join(folder, 'dist'))).sort(), ['review.js', 'summary.js']);
  });

  it('reads no config file with --out', async () => {
    const folder = await copyProjectFixture();
    await writeFile(join(folder, 'dwfb.config.js'), 'export default {\n');

    const { status } = runCommand(['build', join('workflows', 'review', 'entry.js'), '--out', 'review.js'], folder);

    assert.equal(status, 0);
    assert.ok((await readdir(folder)).includes('review.js'));
  });

  it('exits 2 for an entry that no workflow of the config file has or that names a folder, and for a --config file that does not exist or names a folder', async () => {
    const folder = await copyProjectFixture();

    const noWorkflow = runCommand(['build', join('workflows', 'review', 'prompts.js')], folder);
    const noConfig = runCommand(['build', '--config', 'other.config.js'], folder);
    const trailingSeparator = runCommand(['build', 'workflows/review/entry.js/'], folder);
    const configFolderPath = runCommand(['build', '--config', 'dwfb.config.js/.'], folder);

    assert.deepEqual(trailingSeparator, { status: 2, stdout: '', stderr: 'dwfb build: The config file dwfb.config.js has no workflow whose entry is workflows/review/entry.js/.\n' });
    assert.deepEqual(configFolderPath, { status: 2, stdout: '', stderr: 'dwfb build: The config file dwfb.config.js/. is not a file.\n' });
    assert.deepEqual(noWorkflow, {
      status: 2,
      stdout: '',
      stderr: `dwfb build: The config file dwfb.config.js has no workflow whose entry is ${join('workflows', 'review', 'prompts.js')}.\n`,
    });
    assert.deepEqual(noConfig, { status: 2, stdout: '', stderr: 'dwfb build: The config file other.config.js does not exist.\n' });
  });

  it('reads dwfb.config.mjs in a CommonJS package, and names it in a message', async () => {
    const folder = await copyProjectFixture();
    await rename(join(folder, 'dwfb.config.js'), join(folder, 'dwfb.config.mjs'));
    await writeFile(join(folder, 'package.json'), '{ "type": "commonjs" }\n');

    const built = runCommand(['build'], folder);
    const noWorkflow = runCommand(['build', join('workflows', 'review', 'prompts.js')], folder);

    assert.deepEqual({ status: built.status, stderr: built.stderr }, { status: 0, stderr: '' });
    assert.deepEqual((await readdir(join(folder, 'dist'))).sort(), ['review.js', 'summary.js']);
    assert.deepEqual(noWorkflow, {
      status: 2,
      stdout: '',
      stderr: `dwfb build: The config file dwfb.config.mjs has no workflow whose entry is ${join('workflows', 'review', 'prompts.js')}.\n`,
    });
  });

  it('exits 2 and writes nothing when dwfb.config.js and dwfb.config.mjs both exist, and reads the one --config names', async () => {
    const folder = await copyProjectFixture();
    await cp(join(folder, 'dwfb.config.js'), join(folder, 'dwfb.config.mjs'));
    const expected = 'The config files dwfb.config.js and dwfb.config.mjs both exist here, so remove one or name one with --config <path>.\n';

    const both = runCommand(['build'], folder);
    const isDistWritten = (await readdir(folder)).includes('dist');
    const named = runCommand(['build', '--config', 'dwfb.config.mjs'], folder);
    // The summary workflow writes no banner, so locate reads the config file to find its entry.
    const locateBoth = runCommand(['locate', join('dist', 'summary.js'), '1'], folder);

    assert.deepEqual(both, { status: 2, stdout: '', stderr: `dwfb build: ${expected}` });
    assert.equal(isDistWritten, false);
    assert.deepEqual({ status: named.status, stderr: named.stderr }, { status: 0, stderr: '' });
    assert.deepEqual(locateBoth, { status: 2, stdout: '', stderr: `dwfb locate: ${expected}` });
  });

  it('names the recovery for a config file that loads as CommonJS, and no absolute path for a missing import', () => {
    const commonJs = runCommand(['build'], join(CONFIG_FIXTURES, 'commonjs-package'));
    // A config file that --config names stays named after a rename, so the rename is no recovery for it.
    const commonJsNamed = runCommand(['build', '--config', 'dwfb.config.js'], join(CONFIG_FIXTURES, 'commonjs-package'));
    const importMissing = runCommand(['build'], join(CONFIG_FIXTURES, 'import-missing'));

    assert.equal(commonJs.status, 2);
    assert.match(
      commonJs.stderr,
      /\ndwfb build: The config file dwfb\.config\.js does not load\. Unexpected token 'export'\. If the file is an ES module, set "type": "module" in the nearest package\.json, or rename it to dwfb\.config\.mjs\.\n$/,
    );
    assert.equal(commonJsNamed.status, 2);
    assert.match(
      commonJsNamed.stderr,
      /\ndwfb build: The config file dwfb\.config\.js does not load\. Unexpected token 'export'\. If the file is an ES module, set "type": "module" in the nearest package\.json, or name a \.mjs config file with --config\.\n$/,
    );
    assert.deepEqual(importMissing, {
      status: 2,
      stdout: '',
      stderr: "dwfb build: The config file dwfb.config.js does not load. Cannot find module 'missing.js' imported from dwfb.config.js.\n",
    });
  });

  it('exits 2 and names a config file whose load waits on a promise that nothing settles', async () => {
    const folder = await copyProjectFixture();
    await writeFile(join(folder, 'dwfb.config.js'), "await new Promise(() => {});\nexport default { workflows: [{ entry: 'workflows/review/entry.js', out: 'dist/review.js' }] };\n");

    assert.deepEqual(runCommand(['build'], folder), {
      status: 2,
      stdout: '',
      stderr: 'dwfb build: The config file dwfb.config.js does not load. It or a file it imports waits on a promise that nothing settles.\n',
    });
    assert.ok(!(await readdir(folder)).includes('dist'));
  });

  it('writes no script when a later workflow has a usage error', async () => {
    const folder = await copyProjectFixture();
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'workflows/review/entry.js', out: 'dist/review.js' }, { entry: 'workflows/missing.js', out: 'dist/missing.js' }] };\n");

    const { status, stdout, stderr } = runCommand(['build', '--json'], folder);

    assert.deepEqual({ status, stdout, stderr }, { status: 2, stdout: '', stderr: 'dwfb build: The entry file workflows/missing.js does not exist.\n' });
    assert.ok(!(await readdir(folder)).includes('dist'));
  });

  it('names the working directory as . for a config file entry or out that is the working directory', async () => {
    const folder = await copyProjectFixture();
    await writeFile(join(folder, 'out.config.js'), "export default { workflows: [{ entry: 'workflows/review/entry.js', out: '.' }] };\n");
    await writeFile(join(folder, 'entry.config.js'), "export default { workflows: [{ entry: '.', out: 'dist/review.js' }] };\n");

    const outFolder = runCommand(['build', '--config', 'out.config.js'], folder);
    const entryFolder = runCommand(['build', '--config', 'entry.config.js'], folder);

    assert.deepEqual(outFolder, { status: 2, stdout: '', stderr: 'dwfb build: The out path . is not a file.\n' });
    assert.deepEqual(entryFolder, { status: 2, stdout: '', stderr: 'dwfb build: The entry . is not a file.\n' });
  });

  it('prints what is wrong and exits 2 for each config file fixture of a usage error', async () => {
    // Node prints its own warning to stderr ahead of the message for a config file that loads as CommonJS.
    const names = (await readdir(CONFIG_FIXTURES)).filter((name) => name !== 'project' && name !== 'commonjs-package');

    assert.ok(names.length >= 10);
    for (const name of names) {
      const { status, stdout, stderr } = runCommand(['build'], join(CONFIG_FIXTURES, name));
      // Node 26 prints its own trace to stderr ahead of the message for a config file that throws an empty text.
      const message = name === 'throws-empty-text' ? stderr.split('\n').slice(-2).join('\n') : stderr;

      assert.equal(status, 2, name);
      assert.equal(stdout, '', name);
      assert.match(message, /^dwfb build: (The config file|Workflows? \d+(?: and \d+)? of the config file) dwfb\.config\.js [^\n]+\.\n$/, name);
    }
  });
});
