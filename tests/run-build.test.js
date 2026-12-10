import assert from 'node:assert/strict';
import { chmod, cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { OLD_SCRIPT } from './support/existing-file-texts.js';
import { FIXTURES, MODULES_ENTRY } from './support/fixture-paths.js';
import { runCommand } from './support/run-command.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';

after(removeTemporaryFolders);

/**
 * Copies the modules fixture into a temporary folder, so that a built script sits on the drive of its entry.
 * @returns {Promise<string>} The temporary folder, which holds the fixture as `modules`.
 */
async function copyModulesFixture() {
  const folder = await makeTemporaryFolder();
  await cp(join(FIXTURES, 'modules'), join(folder, 'modules'), { recursive: true });
  return folder;
}

describe('dwfb build', () => {
  it('writes the script and prints its path, source count and size', async () => {
    const folder = await copyModulesFixture();

    const { status, stdout } = runCommand(['build', 'modules/entry.js', '--out', 'dist/workflow.js'], folder);
    const script = await readFile(join(folder, 'dist', 'workflow.js'), 'utf8');

    assert.equal(status, 0);
    assert.equal(stdout, `Built dist/workflow.js from 7 source files, ${Buffer.byteLength(script)} bytes.\n`);
  });

  it('writes the same bytes from two working directories', async () => {
    const folder = await copyModulesFixture();
    const out = join(folder, 'workflow.js');

    runCommand(['build', join('modules', 'entry.js'), '--out', out], folder);
    const first = await readFile(out);
    runCommand(['build', 'entry.js', '--out', out], join(folder, 'modules'));
    const second = await readFile(out);

    assert.ok(first.length > 0);
    assert.ok(first.equals(second));
  });

  it('writes the same bytes and paths from a folder reached through a link', async () => {
    const folder = await makeTemporaryFolder();
    const realFolder = join(folder, 'real');
    const linkFolder = join(folder, 'link');
    await mkdir(realFolder);
    await writeFile(join(realFolder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { a } from './a.js';\nreturn a;\n");
    await writeFile(join(realFolder, 'a.js'), 'export const a = 1;\n');
    await symlink(realFolder, linkFolder, 'junction');

    const throughLink = runCommand(['build', 'entry.js', '--out', 'out.js', '--json'], linkFolder);
    const first = await readFile(join(realFolder, 'out.js'));
    const direct = runCommand(['build', 'entry.js', '--out', 'out.js', '--json'], realFolder);
    const second = await readFile(join(realFolder, 'out.js'));

    assert.deepEqual(JSON.parse(throughLink.stdout).workflows[0].sources, ['entry.js', 'a.js']);
    assert.equal(throughLink.stdout, direct.stdout);
    assert.match(first.toString('utf8'), /from entry\.js\./);
    assert.ok(first.equals(second));
  });

  it('names the entry, out and sources against one base from a folder reached through a link', async () => {
    const folder = await makeTemporaryFolder();
    const realFolder = join(folder, 'real');
    const linkFolder = join(folder, 'link');
    await mkdir(realFolder);
    await writeFile(join(realFolder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { a } from './a.js';\nreturn a;\n");
    await writeFile(join(realFolder, 'a.js'), 'export const a = 1;\n');
    await symlink(realFolder, linkFolder, 'junction');

    const written = runCommand(['build', join(realFolder, 'entry.js'), '--out', join(realFolder, 'dist', 'out.js'), '--json'], linkFolder);
    const writtenText = runCommand(['build', join(realFolder, 'entry.js'), '--out', join(realFolder, 'dist', 'out.js')], linkFolder);
    // On POSIX the working directory's name is its real path, so only a link below it tells the two bases apart.
    const belowLink = runCommand(['build', join('link', 'entry.js'), '--out', join('link', 'dist', 'below.js'), '--json'], folder);
    const { entry, out, sources } = JSON.parse(written.stdout).workflows[0];
    const below = JSON.parse(belowLink.stdout).workflows[0];

    assert.equal(written.status, 0);
    assert.deepEqual({ entry, out, sources }, { entry: 'entry.js', out: 'dist/out.js', sources: ['entry.js', 'a.js'] });
    assert.match(writtenText.stdout, /^Built dist\/out\.js from 2 source files/);
    assert.equal(belowLink.status, 0);
    assert.deepEqual(
      { entry: below.entry, out: below.out, sources: below.sources },
      { entry: 'real/entry.js', out: 'real/dist/below.js', sources: ['real/entry.js', 'real/a.js'] },
    );
  });

  it('leaves out the banner with --no-banner', async () => {
    const folder = await makeTemporaryFolder();
    const out = join(folder, 'workflow.js');

    runCommand(['build', MODULES_ENTRY, '--out', out, '--no-banner']);

    assert.doesNotMatch(await readFile(out, 'utf8'), /Built by dynamic-workflow-bundler/);
  });

  it('prints one JSON object with --json, with paths relative to the working directory', async () => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { a } from './a.js';\nreturn a;\n");
    await writeFile(join(folder, 'a.js'), 'export const a = 1;\n');

    const written = runCommand(['build', 'entry.js', '--out', 'dist/out.js', '--json'], folder);
    const script = await readFile(join(folder, 'dist', 'out.js'), 'utf8');

    assert.equal(written.status, 0);
    assert.deepEqual(JSON.parse(written.stdout), {
      ok: true,
      workflows: [{ entry: 'entry.js', out: 'dist/out.js', status: 'written', bytes: Buffer.byteLength(script), sources: ['entry.js', 'a.js'], findings: [] }],
    });

    await writeFile(join(folder, 'a.js'), 'export let a = 1;\n');
    const failed = runCommand(['build', 'entry.js', '--out', 'dist/out.js', '--json'], folder);

    assert.equal(failed.status, 1);
    assert.deepEqual(JSON.parse(failed.stdout), {
      ok: false,
      workflows: [
        {
          entry: 'entry.js',
          out: 'dist/out.js',
          status: 'failed',
          bytes: null,
          sources: ['entry.js', 'a.js'],
          findings: [
            {
              rule: 'export-not-constant',
              message: 'The module exports a let binding',
              fix: 'Export a const, and keep state that changes in an exported object or function',
              file: 'a.js',
              line: 1,
              column: 1,
            },
          ],
        },
      ],
    });
    assert.equal(await readFile(join(folder, 'dist', 'out.js'), 'utf8'), script);
  });

  it('prints each finding in the finding format and exits 1', async () => {
    const folder = join(FIXTURES, 'rules', 'import-not-relative');

    const { status, stdout } = runCommand(['build', 'entry.js', '--out', 'out.js'], folder);

    assert.equal(status, 1);
    assert.equal(
      stdout,
      'entry.js:2:20 import-not-relative The specifier "helper-package" does not start with ./ or ../. Import a source file by a path that starts with ./ or ../.\n',
    );
  });

  it('exits 2 for a missing entry, no --out and no config file, two entries, an empty entry, --out or --config, and an --out that is a source', () => {
    const cases = [
      { args: ['build', 'missing.js', '--out', 'out.js'], message: /does not exist/ },
      { args: ['build', 'entry.js'], message: /^dwfb build: No config file dwfb\.config\.js or dwfb\.config\.mjs exists here, so name the built script with --out <file>\.\n$/ },
      { args: ['build'], message: /^dwfb build: No config file dwfb\.config\.js or dwfb\.config\.mjs exists here, so name an entry file\.\n$/ },
      { args: ['build', '--check'], message: /No config file dwfb\.config\.js or dwfb\.config\.mjs exists here/ },
      { args: ['build', 'entry.js', 'other.js', '--out', 'out.js'], message: /Name one entry file/ },
      { args: ['build', '', '--out', 'out.js'], message: /Name one entry file/ },
      { args: ['build', 'entry.js', '--out', ''], message: /Name the built script with --out <file>/ },
      { args: ['build', '--config', ''], message: /^dwfb build: Name the config file with --config <path>\.\n\nUsage: dwfb build/ },
      { args: ['build', '--out', 'out.js'], message: /Name the entry file that --out builds/ },
      { args: ['build', 'entry.js', '--out', 'out.js', '--config', 'dwfb.config.js'], message: /Name --out or --config, not both/ },
      { args: ['build', 'entry.js', '--out', 'lib/counter.js'], message: /is a source/ },
    ];

    for (const { args, message } of cases) {
      const { status, stdout, stderr } = runCommand(args, join(FIXTURES, 'modules'));
      assert.equal(status, 2, args.join(' '));
      assert.equal(stdout, '');
      assert.match(stderr, message);
    }
  });

  it('names the command that rewrites a missing or differing script, with the paths and --no-banner of the check', async () => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');

    const missing = runCommand(['build', 'entry.js', '--out', 'my out.js', '--check', '--json'], folder);
    const missingText = runCommand(['build', join(folder, 'entry.js'), '--out', 'my out.js', '--check'], folder);
    const missingParenthesis = runCommand(['build', 'entry.js', '--out', 'out(1).js', '--check'], folder);
    runCommand(['build', 'entry.js', '--out', 'my out.js'], folder);
    const stale = runCommand(['build', 'entry.js', '--out', 'my out.js', '--no-banner', '--check'], folder);

    assert.equal(missing.status, 1);
    assert.equal(JSON.parse(missing.stdout).workflows[0].status, 'missing');
    assert.deepEqual(missingText, { status: 1, stdout: 'my out.js does not exist. Run dwfb build entry.js --out "my out.js".\n', stderr: '' });
    assert.equal(missingParenthesis.stdout, 'out(1).js does not exist. Run dwfb build entry.js --out "out(1).js".\n');
    assert.equal(stale.status, 1);
    assert.match(stale.stdout, /^my out\.js:2 differs from the script the build gives\. .* Run dwfb build entry\.js --out "my out\.js" --no-banner\.\n$/);
  });

  it('exits 2 and keeps the bytes of a hand-written file at --out, with and with no --json, and --check reports it as a file that differs', async () => {
    const folder = await makeTemporaryFolder();
    const notes = '# Notes\n\nWritten by hand.\n';
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(join(folder, 'notes.md'), notes);
    const expected = {
      status: 2,
      stdout: '',
      stderr: 'dwfb build: The out file notes.md exists and is no script that dwfb build wrote with a banner, so remove the file or name another one.\n',
    };

    const plain = runCommand(['build', 'entry.js', '--out', 'notes.md'], folder);
    const json = runCommand(['build', 'entry.js', '--out', 'notes.md', '--json'], folder);
    const checked = runCommand(['build', 'entry.js', '--out', 'notes.md', '--check'], folder);

    assert.deepEqual(plain, expected);
    assert.deepEqual(json, expected);
    assert.deepEqual(checked, {
      status: 1,
      stdout: 'notes.md:1 differs from the script the build gives. The line comes from entry.js:1. Run dwfb build entry.js --out notes.md.\n',
      stderr: '',
    });
    assert.equal(await readFile(join(folder, 'notes.md'), 'utf8'), notes);
  });

  it('replaces its own output with and with no banner, and refuses the output of --no-banner for a build with a banner', async () => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');

    const statuses = [
      runCommand(['build', 'entry.js', '--out', 'banner.js'], folder).status,
      runCommand(['build', 'entry.js', '--out', 'banner.js'], folder).status,
      runCommand(['build', 'entry.js', '--out', 'plain.js', '--no-banner'], folder).status,
      runCommand(['build', 'entry.js', '--out', 'plain.js', '--no-banner'], folder).status,
    ];
    const plainScript = await readFile(join(folder, 'plain.js'), 'utf8');
    const bannerOverPlain = runCommand(['build', 'entry.js', '--out', 'plain.js'], folder);

    assert.deepEqual(statuses, [0, 0, 0, 0]);
    assert.deepEqual(bannerOverPlain, {
      status: 2,
      stdout: '',
      stderr: 'dwfb build: The out file plain.js exists and is no script that dwfb build wrote with a banner, so remove the file or name another one.\n',
    });
    assert.equal(await readFile(join(folder, 'plain.js'), 'utf8'), plainScript);
  });

  it('prints a contract finding of the built script at its source line and exits 1, and builds it with --no-validate', async () => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nimport { stamp } from \'./clock.js\';\nreturn stamp();\n');
    await writeFile(join(folder, 'clock.js'), 'export function stamp() {\n  return Date.now();\n}\n');

    const refused = runCommand(['build', 'entry.js', '--out', 'out.js'], folder);
    const missing = runCommand(['build', 'entry.js', '--out', 'out.js', '--no-validate', '--check'], folder);
    const built = runCommand(['build', 'entry.js', '--out', 'out.js', '--no-validate'], folder);

    assert.deepEqual(refused, {
      status: 1,
      stdout: 'clock.js:2:10 clock-unavailable The script uses Date.now, which throws in the runtime when called. Pass the time through args, or stamp the result after the workflow returns.\n',
      stderr: '',
    });
    assert.equal(missing.stdout, 'out.js does not exist. Run dwfb build entry.js --out out.js --no-validate.\n');
    assert.equal(built.status, 0);
    assert.match(built.stdout, /^Built out\.js from 2 source files, \d+ bytes\.\n$/);
  });

  it('names the file and the cause of a file system failure, exits 2 and prints no stack', async (context) => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport './a.js';\n");
    await writeFile(join(folder, 'a.js'), '');
    await writeFile(join(folder, 'out.js'), OLD_SCRIPT);
    // Windows refuses a rename over a read-only file, and POSIX refuses to open a file with no read permission.
    const failingFile = process.platform === 'win32' ? 'out.js' : 'a.js';
    const expected = process.platform === 'win32' ? '(rename EPERM)' : '(open EACCES)';
    if (process.getuid?.() === 0) return context.skip('root reads every file');
    await chmod(join(folder, failingFile), process.platform === 'win32' ? 0o444 : 0o000);
    const linkFolder = join(await makeTemporaryFolder(), 'link');
    await symlink(folder, linkFolder, 'junction');

    try {
      const { status, stdout, stderr } = runCommand(['build', 'entry.js', '--out', 'out.js'], folder);
      const throughLink = runCommand(['build', join(folder, 'entry.js'), '--out', join(folder, 'out.js')], linkFolder);
      assert.deepEqual({ status, stdout, stderr }, { status: 2, stdout: '', stderr: `dwfb build: Could not read or write ${failingFile} ${expected}.\n` });
      assert.deepEqual(throughLink, { status: 2, stdout: '', stderr: `dwfb build: Could not read or write ${failingFile} ${expected}.\n` });
    } finally {
      await chmod(join(folder, failingFile), 0o644);
    }
  });

  it('names the path of a file system failure as given when a folder above it cannot be searched', async (context) => {
    if (process.platform === 'win32') return context.skip('Windows has no search permission on a folder');
    if (process.getuid?.() === 0) return context.skip('root searches every folder');
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\n');
    await mkdir(join(folder, 'locked', 'dist'), { recursive: true });
    await chmod(join(folder, 'locked'), 0o000);

    try {
      const { status, stdout, stderr } = runCommand(['build', 'entry.js', '--out', 'locked/dist/out.js'], folder);
      assert.deepEqual({ status, stdout }, { status: 2, stdout: '' });
      assert.match(stderr, /^dwfb build: Could not read or write locked\/dist\/out\.js \(\w+ EACCES\)\.\n$/);
    } finally {
      await chmod(join(folder, 'locked'), 0o755);
    }
  });

  it('names the out file and the cause when --check cannot read it, and exits 2', async (context) => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\n');
    await writeFile(join(folder, 'out.js'), '');
    if (process.platform === 'win32') return context.skip('Windows reads every file that chmod changes');
    if (process.getuid?.() === 0) return context.skip('root reads every file');
    await chmod(join(folder, 'out.js'), 0o000);

    try {
      const { status, stdout, stderr } = runCommand(['build', 'entry.js', '--out', 'out.js', '--check'], folder);
      assert.deepEqual({ status, stdout, stderr }, { status: 2, stdout: '', stderr: 'dwfb build: Could not read or write out.js (open EACCES).\n' });
    } finally {
      await chmod(join(folder, 'out.js'), 0o644);
    }
  });
});
