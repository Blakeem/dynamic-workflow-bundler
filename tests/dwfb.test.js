import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { MODULES_ENTRY } from './support/fixture-paths.js';
import { runCommand } from './support/run-command.js';
import { sliceMarkdownSection } from './support/slice-markdown-section.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';

const PACKAGE = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

after(removeTemporaryFolders);

describe('dwfb', () => {
  it('prints the package version', () => {
    assert.deepEqual(runCommand(['--version']), { status: 0, stdout: `${PACKAGE.version}\n`, stderr: '' });
  });

  it('prints usage for --help and build --help', () => {
    const main = runCommand(['--help']);
    const buildHelp = runCommand(['build', '--help']);

    assert.equal(main.status, 0);
    assert.match(main.stdout, /^Usage: dwfb <command>/);
    assert.equal(buildHelp.status, 0);
    assert.match(buildHelp.stdout, /^Usage: dwfb build \[<entry>\] \[--out <file>\]/);
    assert.match(buildHelp.stdout, /--config <path> {3}Read this config file in place of dwfb\.config\.js or dwfb\.config\.mjs\./);
    assert.match(buildHelp.stdout, /\n {2}--out <file> {6}Write the built script to this file\.\n {20}An existing file must be a built script\.\n/);
    assert.match(buildHelp.stdout, /\n {2}--no-banner {7}Leave out the banner line\.\n {20}Such a build can replace a hand-written workflow script\.\n {2}--no-validate {5}Skip the check of the built script against the rules of the runtime and the API\.\n/);
  });

  it('prints usage to stderr and exits 2 with no command, an unknown command or an unknown option', () => {
    for (const args of [[], ['bundle'], ['--verbose'], ['build', MODULES_ENTRY, '--out', 'x.js', '--watch']]) {
      const { status, stdout, stderr } = runCommand(args);
      assert.equal(status, 2, args.join(' '));
      assert.equal(stdout, '');
      assert.match(stderr, /Usage: dwfb/);
    }
  });

  it('names the extra argument after --help or --version', () => {
    for (const args of [['--help', 'build'], ['--version', '']]) {
      const { status, stdout, stderr } = runCommand(args);
      assert.equal(status, 2, args.join(' '));
      assert.equal(stdout, '');
      assert.ok(stderr.startsWith(`dwfb: The option ${args[0]} takes no other argument, and ${JSON.stringify(args[1])} follows it.\n`), stderr);
    }
  });
});

describe('README quick start', () => {
  const README = new URL('../README.md', import.meta.url);
  const QUICK_START_HEADING = '\n## Quick start\n';
  const QUICK_START_FILE_PATTERN = /^`(?<path>[^`\n]+)`:\n\n```(?:js|text)\n(?<code>[^]*?)```$/gm;
  const QUICK_START_RUN_PATTERN = /^\$ npx dwfb (?<args>[^\n]*)\n(?<output>[^]*?)```$/gm;

  it('builds, validates and simulates the example of the README section on the quick start as it shows', async () => {
    const section = sliceMarkdownSection(await readFile(README, 'utf8'), QUICK_START_HEADING);
    const exampleFiles = [...section.matchAll(QUICK_START_FILE_PATTERN)].map((match) => match.groups);
    const runs = [...section.matchAll(QUICK_START_RUN_PATTERN)].map((match) => match.groups);
    const folder = await makeTemporaryFolder();

    assert.deepEqual(exampleFiles.map(({ path }) => path), ['workflows/review/entry.js', 'workflows/review/review.js', 'workflows/review/review-prompt.md', 'workflows/review/scenarios.mjs']);
    assert.deepEqual(runs.map(({ args }) => args.split(' ')[0]), ['build', 'validate', 'simulate'], 'The README section on the quick start shows a build, a validate and a simulate command, in that order');
    // A CommonJS package, since the README says that the .mjs scenarios file loads in any package.
    await writeFile(join(folder, 'package.json'), '{ "type": "commonjs" }\n');
    for (const { path, code } of exampleFiles) {
      await mkdir(join(folder, dirname(path)), { recursive: true });
      await writeFile(join(folder, path), code);
    }
    for (const { args, output } of runs) assert.deepEqual(runCommand(args.split(' '), folder), { status: 0, stdout: output, stderr: '' }, args);
  });
});
