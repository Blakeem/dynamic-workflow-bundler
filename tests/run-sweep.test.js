import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { DOC_FILE_PATTERN } from './support/doc-example-files.js';
import { runCommand } from './support/run-command.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';

const SWEEP_DOC = new URL('../docs/sweep.md', import.meta.url);
const DOC_RUN_PATTERN = /^\$ dwfb (?<args>sweep [^\n]*)\n(?<output>[^]*?)```$/m;
const META = "export const meta = { name: 'p', description: 'd' };\n";
const SHOWN_SCRIPT = `${META}// @dead-agent-end no plan\nconst plan = await agent('Plan.', { label: 'plan' });\nif (plan === null) throw new Error('no plan');\nreturn { status: 'done' };\n`;
const IGNORED_SCRIPT = `${META}// @dead-agent-end no plan\nawait agent('Plan.', { label: 'plan' });\nreturn { status: 'done' };\n`;
const SCENARIOS = "export default [{ name: 'plans', respond: { plan: 'ok' } }];\n";
const SHOWN_OUTPUT = 'shown.js: 1 role\n  plan: shown, call 0 of "plans"\n';
const IGNORED_OUTPUT = [
  'ignored.js:3:31 dead-agent-end-missing With call 0 (label "plan") of the scenario "plans" dead, the simulation returns the status "done", which does not hold "no plan" of a // @dead-agent-end comment of the role "plan". Make the script end with that text when an agent of the role dies, or change the comment.',
  'ignored.js: 1 role',
  '  plan: not shown, call 0 of "plans"',
  '',
].join('\n');

after(removeTemporaryFolders);

/**
 * @returns {Promise<string>} A new folder of an ES module package that holds a script that shows the death of its
 *   role, a script that ignores it, and their scenarios file.
 */
async function writeSweepFolder() {
  const folder = await makeTemporaryFolder();
  await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
  await writeFile(join(folder, 'shown.js'), SHOWN_SCRIPT);
  await writeFile(join(folder, 'ignored.js'), IGNORED_SCRIPT);
  await writeFile(join(folder, 'plans.scenarios.js'), SCENARIOS);
  return folder;
}

describe('dwfb sweep', () => {
  it('prints a shown role and exits 0', async () => {
    const folder = await writeSweepFolder();

    assert.deepEqual(runCommand(['sweep', 'shown.js', '--scenarios', 'plans.scenarios.js'], folder), { status: 0, stdout: SHOWN_OUTPUT, stderr: '' });
  });

  it('prints the finding of a role whose death the script does not show, its role line, and exits 1', async () => {
    const folder = await writeSweepFolder();

    assert.deepEqual(runCommand(['sweep', 'ignored.js', '--scenarios', 'plans.scenarios.js'], folder), { status: 1, stdout: IGNORED_OUTPUT, stderr: '' });
  });

  it('prints a line per unread scenario and no role line, and exits 1', async () => {
    const folder = await writeSweepFolder();
    await writeFile(join(folder, 'stops.scenarios.js'), "export default [{ name: 'no answer', respond: {} }];\n");
    const { status, stdout, stderr } = runCommand(['sweep', 'shown.js', '--scenarios', 'stops.scenarios.js'], folder);

    assert.deepEqual({ status, stderr }, { status: 1, stderr: '' });
    assert.match(stdout, /^shown\.js no answer: not read, since stopped at call 0 \(label "plan"\): [^\n]*\.\n$/);
  });

  it('prints one JSON object with --json, with ok true and exit 0 for a script with no finding', async () => {
    const folder = await writeSweepFolder();
    const shown = runCommand(['sweep', 'shown.js', '--scenarios', 'plans.scenarios.js', '--json'], folder);
    const ignored = runCommand(['sweep', 'ignored.js', '--scenarios', 'plans.scenarios.js', '--json'], folder);
    const shownResult = JSON.parse(shown.stdout);
    const ignoredResult = JSON.parse(ignored.stdout);
    const role = { role: 'plan', line: 3, column: 44, endTexts: ['no plan'], logTexts: [], scenario: 'plans', call: 0, label: 'plan', end: { kind: 'threw', name: 'Error', message: 'no plan' }, newLogs: [], shown: true };

    assert.deepEqual({ status: shown.status, stderr: shown.stderr }, { status: 0, stderr: '' });
    assert.deepEqual(Object.keys(shownResult), ['ok', 'runtime', 'scripts']);
    assert.deepEqual(Object.keys(shownResult.scripts[0]), ['ok', 'script', 'scenarios', 'scenarioCount', 'roles', 'findings', 'unread']);
    assert.deepEqual(shownResult, { ok: true, runtime: CONTRACT_RUNTIME_VERSION, scripts: [{ ok: true, script: 'shown.js', scenarios: 'plans.scenarios.js', scenarioCount: 1, roles: [role], findings: [], unread: [] }] });
    assert.deepEqual({ status: ignored.status, stderr: ignored.stderr, ok: ignoredResult.ok }, { status: 1, stderr: '', ok: false });
    assert.deepEqual(ignoredResult.scripts[0].findings.map(({ rule }) => rule), ['dead-agent-end-missing']);
  });

  it('sweeps the out of each workflow of the config file that has scenarios, and skips the others with no line', async () => {
    const folder = await writeSweepFolder();
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'ignored.js', out: 'ignored.js' }, { entry: 'shown.js', out: 'shown.js', scenarios: 'plans.scenarios.js' }] };\n");

    assert.deepEqual(runCommand(['sweep'], folder), { status: 0, stdout: SHOWN_OUTPUT, stderr: '' });
    assert.deepEqual(runCommand(['sweep', 'shown.js'], folder), { status: 0, stdout: SHOWN_OUTPUT, stderr: '' });
  });

  it('exits 2 and prints no result for each usage error', async () => {
    const folder = await writeSweepFolder();
    const cases = [
      [['sweep', ''], /^dwfb sweep: Name one workflow script\.\n\nUsage: dwfb sweep/],
      [['sweep', 'shown.js', 'ignored.js', '--scenarios', 'plans.scenarios.js'], /^dwfb sweep: Name one workflow script\.\n\nUsage: dwfb sweep/],
      [['sweep', 'shown.js', '--scenarios', ''], /^dwfb sweep: Name the scenarios file with --scenarios <file>\.\n\nUsage: dwfb sweep/],
      [['sweep', '--config', ''], /^dwfb sweep: Name the config file with --config <path>\.\n\nUsage: dwfb sweep/],
      [['sweep', '--scenarios', 'plans.scenarios.js'], /^dwfb sweep: Name the script that --scenarios sweeps\.\n\nUsage: dwfb sweep/],
      [['sweep', 'shown.js', '--scenarios', 'plans.scenarios.js', '--config', 'dwfb.config.js'], /^dwfb sweep: Name --scenarios or --config, not both, since a named scenarios file needs no config file\.\n\nUsage: dwfb sweep/],
      [['sweep', 'shown.js', '--scenarios', 'plans.scenarios.js', '--scenario', 'plans'], /^dwfb sweep: Unknown option '--scenario'[^]*\n\nUsage: dwfb sweep/],
      [['sweep', 'shown.js'], /^dwfb sweep: No config file dwfb\.config\.js or dwfb\.config\.mjs exists here, so name the scenarios file with --scenarios <file>\.\n$/],
      [['sweep', 'shown.js', '--scenarios', 'missing.js'], /^dwfb sweep: The scenarios file missing\.js does not exist\.\n$/],
      [['sweep', 'shown.js', '--scenarios', 'throws.scenarios.js'], /^dwfb sweep: The simulation of shown\.js with the scenario "a" of throws\.scenarios\.js cannot run\. The scenario's respond threw at call 0 \(label "plan"\)\. No answer written\.\n$/],
    ];
    await writeFile(join(folder, 'throws.scenarios.js'), "export default [{ name: 'a', respond: () => { throw new Error('No answer written'); } }];\n");

    for (const [args, message] of cases) {
      const { status, stdout, stderr } = runCommand(args, folder);
      assert.deepEqual({ status, stdout }, { status: 2, stdout: '' }, args.join(' '));
      assert.match(stderr, message, args.join(' '));
    }
  });

  it('names the workflow of a scenarios file that does not load, and prints no result of an earlier workflow', async () => {
    const folder = await writeSweepFolder();
    await writeFile(join(folder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'shown.js', out: 'shown.js', scenarios: 'plans.scenarios.js' }, { entry: 'ignored.js', out: 'ignored.js', scenarios: 'missing.scenarios.js' }] };\n");

    assert.deepEqual(runCommand(['sweep'], folder), { status: 2, stdout: '', stderr: 'dwfb sweep: The scenarios of the workflow whose entry is ignored.js cannot load. The scenarios file missing.scenarios.js does not exist.\n' });
  });

  it('prints its usage for --help, with what a dead call, a directive, an end text and a new log line are', () => {
    const { status, stdout } = runCommand(['sweep', '--help']);

    assert.equal(status, 0);
    assert.match(stdout, /^Usage: dwfb sweep \[<script>\] \[--scenarios <file>\] \[--config <path>\] \[--json\] \[--help\]\n/);
    assert.match(stdout, /\nA dead call gets null in place of its scripted return/);
    assert.match(stdout, /\n\/\/ @dead-agent-end <text> says [^]* \/\/ @dead-agent-log <text> says /);
    assert.match(stdout, /it marks each label property that gives a role and whose key starts on the first\nline below it/);
    assert.match(stdout, /A role whose\nlabel a \/\/ @unreached comment marks is not swept\./);
    assert.match(stdout, /\nThe dead call of a role is the first call/);
    assert.match(stdout, /The end text of a simulation is /);
    assert.match(stdout, /A new log line is /);
    assert.match(stdout, /\n {2}--scenarios <file> {3}Read the scenarios of the script from this file\.\n/);
  });

  it('prints what docs/sweep.md shows, for its example script and scenarios file', async () => {
    const doc = await readFile(SWEEP_DOC, 'utf8');
    const exampleFiles = [...doc.matchAll(DOC_FILE_PATTERN)].map((match) => match.groups);
    const run = DOC_RUN_PATTERN.exec(doc)?.groups;
    const folder = await makeTemporaryFolder();

    assert.deepEqual(exampleFiles.map(({ path }) => path), ['.claude/workflows/fix.js', 'workflows/fix/scenarios.js']);
    assert.ok(run !== undefined, 'docs/sweep.md shows no $ dwfb sweep command');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    for (const { path, code } of exampleFiles) {
      await mkdir(join(folder, dirname(path)), { recursive: true });
      await writeFile(join(folder, path), code);
    }
    assert.deepEqual(runCommand(run.args.split(' '), folder), { status: 1, stdout: run.output, stderr: '' });
  });

  it('is listed in the main usage between snapshot and validate', () => {
    assert.match(runCommand(['--help']).stdout, /\n {2}snapshot [^]*\n {2}sweep \[<script>\] \[--scenarios <file>\]\n {35}Run each scenario of a workflow script, then one scenario again per\n {35}role [^]*\n {2}validate /);
  });
});
