import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { PROBE_SCRIPT_FILE } from '../src/probe-script.js';
import { runCommand } from './support/run-command.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';

const PROBE_DOC = new URL('../docs/probe.md', import.meta.url);
const DOC_RUN_PATTERN = /^\$ dwfb (?<args>probe [^\n]*)\n(?<output>[^]*?)```$/m;
const REPO_FOLDER = fileURLToPath(new URL('..', import.meta.url));
const MEASURED_REPORT = fileURLToPath(new URL('./fixtures/runtime/runtime-probe.measured.json', import.meta.url));
const MEASURED = JSON.parse(await readFile(MEASURED_REPORT, 'utf8'));
const FACT_COUNT = Object.keys(MEASURED.result.facts).length;
const SCRIPT_PATH = '.claude/workflows/dwfb-probe.js';
const WROTE_LINE = `Wrote the probe script to ${SCRIPT_PATH}. Run it as a workflow in Claude Code, save the result as JSON, and pass that file to dwfb probe --check.\n`;

after(removeTemporaryFolders);

/**
 * @param {string} folder
 * @returns {Promise<void>} Writes `report.json`, the measured report with one changed, one missing and one added fact.
 */
async function writeDifferingReport(folder) {
  const { 'clock: Date.now': missing, ...facts } = MEASURED.result.facts;

  assert.equal(typeof missing, 'string');
  facts['names: setTimeout id'] = 'ok: object';
  facts['values: added'] = 'ok: 1';
  await writeFile(join(folder, 'report.json'), JSON.stringify({ ...MEASURED.result, facts }));
}

describe('dwfb probe', () => {
  it('writes the probe script, prints one line and exits 0, and the script passes dwfb validate', async () => {
    const folder = await makeTemporaryFolder();

    assert.deepEqual(runCommand(['probe', '--out', SCRIPT_PATH], folder), { status: 0, stdout: WROTE_LINE, stderr: '' });
    assert.equal(await readFile(join(folder, SCRIPT_PATH), 'utf8'), await readFile(PROBE_SCRIPT_FILE, 'utf8'));
    assert.equal(runCommand(['validate', SCRIPT_PATH], folder).status, 0);
  });

  it('prints the result of probe() for --out --json', async () => {
    const folder = await makeTemporaryFolder();
    const { status, stdout, stderr } = runCommand(['probe', '--out', SCRIPT_PATH, '--json'], folder);

    assert.deepEqual({ status, stderr }, { status: 0, stderr: '' });
    assert.deepEqual(JSON.parse(stdout), { ok: true, runtime: CONTRACT_RUNTIME_VERSION, out: SCRIPT_PATH, factCount: FACT_COUNT });
  });

  it('refuses to replace a file that is no probe script, and exits 2', async () => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'notes.js'), 'hand written\n');

    assert.deepEqual(runCommand(['probe', '--out', 'notes.js'], folder), {
      status: 2,
      stdout: '',
      stderr: 'dwfb probe: The out file notes.js exists and is no probe script that dwfb probe wrote, so remove the file or name another one.\n',
    });
    assert.equal(await readFile(join(folder, 'notes.js'), 'utf8'), 'hand written\n');
  });

  it('prints the written script relative to the working directory for an absolute --out path, also with --json', async () => {
    const folder = await makeTemporaryFolder();
    const absoluteOut = join(folder, SCRIPT_PATH);
    const { status, stdout, stderr } = runCommand(['probe', '--out', absoluteOut, '--json'], folder);

    assert.deepEqual(runCommand(['probe', '--out', absoluteOut], folder), { status: 0, stdout: WROTE_LINE, stderr: '' });
    assert.deepEqual({ status, stderr }, { status: 0, stderr: '' });
    assert.equal(JSON.parse(stdout).out, SCRIPT_PATH);
  });

  it('prints one line and exits 0 for the measured report, with the report relative to the working directory', () => {
    assert.deepEqual(runCommand(['probe', '--check', MEASURED_REPORT], REPO_FOLDER), {
      status: 0,
      stdout: `tests/fixtures/runtime/runtime-probe.measured.json: ${FACT_COUNT} facts, each as on Claude Code ${CONTRACT_RUNTIME_VERSION}.\n`,
      stderr: '',
    });
  });

  it('prints each fact that differs and exits 1', async () => {
    const folder = await makeTemporaryFolder();
    await writeDifferingReport(folder);
    const { status, stdout, stderr } = runCommand(['probe', '--check', 'report.json'], folder);

    assert.deepEqual({ status, stderr }, { status: 1, stderr: '' });
    assert.equal(
      stdout,
      [
        '"names: setTimeout id"',
        '  runtime:  "ok: object"',
        '  expected: "ok: number"',
        '"clock: Date.now"',
        '  runtime:  not in the report',
        `  expected: "${MEASURED.result.facts['clock: Date.now']}"`,
        '"values: added"',
        '  runtime:  "ok: 1"',
        '  expected: not known to this version of dwfb',
        `report.json: 2 of ${FACT_COUNT} facts differ from Claude Code ${CONTRACT_RUNTIME_VERSION}, and the report holds 1 fact that this version of dwfb does not know.`,
        '',
      ].join('\n'),
    );
  });

  it('prints the result of probe() for --check --json, and exits 1 for a difference', async () => {
    const folder = await makeTemporaryFolder();
    await writeDifferingReport(folder);
    const { status, stdout, stderr } = runCommand(['probe', '--check', 'report.json', '--json'], folder);

    assert.deepEqual({ status, stderr }, { status: 1, stderr: '' });
    assert.deepEqual(JSON.parse(stdout), {
      ok: false,
      runtime: CONTRACT_RUNTIME_VERSION,
      report: 'report.json',
      factCount: FACT_COUNT,
      differences: [
        { fact: 'names: setTimeout id', runtime: 'ok: object', expected: 'ok: number' },
        { fact: 'clock: Date.now', runtime: null, expected: MEASURED.result.facts['clock: Date.now'] },
        { fact: 'values: added', runtime: 'ok: 1', expected: null },
      ],
    });
  });

  it('exits 2 for a report that holds no probe report', async () => {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'other.json'), '{ "result": { "status": "done" } }\n');
    const { status, stdout, stderr } = runCommand(['probe', '--check', 'other.json'], folder);

    assert.deepEqual({ status, stdout }, { status: 2, stdout: '' });
    assert.match(stderr, /^dwfb probe: The probe report other\.json holds no object whose probe is dwfb-runtime-probe [^\n]*\.\n$/);
  });

  it('prints a usage error and exits 2 for both options, for neither, for an empty value and for an argument', () => {
    const cases = [
      [['probe', '--out', 'a.js', '--check', 'r.json'], 'Name --out <file> or --check <report>, not both.'],
      [['probe'], 'Name --out <file> to write the probe script, or --check <report> to check a probe report.'],
      [['probe', '--json'], 'Name --out <file> to write the probe script, or --check <report> to check a probe report.'],
      [['probe', '--out', ''], 'Name the file of the probe script with --out <file>.'],
      [['probe', '--check', ''], 'Name the probe report with --check <report>.'],
      [['probe', 'r.json'], 'The command takes no argument "r.json", only --out <file> or --check <report>.'],
      [['probe', '--out'], "Option '--out <value>' argument missing"],
      [['probe', '--report', 'r.json'], "Unknown option '--report'"],
    ];

    for (const [args, message] of cases) {
      const { status, stdout, stderr } = runCommand(args);
      assert.deepEqual({ status, stdout }, { status: 2, stdout: '' }, args.join(' '));
      assert.ok(stderr.startsWith(`dwfb probe: ${message}`), `${args.join(' ')}: ${stderr}`);
      assert.match(stderr, /\n\nUsage: dwfb probe /, args.join(' '));
    }
  });

  it('prints its usage for --help, with the steps of use and what the facts do not cover', () => {
    const { status, stdout, stderr } = runCommand(['probe', '--help']);

    assert.deepEqual({ status, stderr }, { status: 0, stderr: '' });
    assert.match(stdout, /^Usage: dwfb probe \(--out <file> \| --check <report>\) \[--json\] \[--help\]\n/);
    assert.match(stdout, /\n {2}1\. dwfb probe --out [^\n]*\n {2}2\. [^\n]*\n {2}3\. dwfb probe --check /);
    assert.ok(stdout.includes(`On Claude Code ${CONTRACT_RUNTIME_VERSION} the probe script starts no agent and uses no tokens.`));
    assert.match(stdout, /A difference means /);
    assert.match(stdout, /The facts do not cover /);
    assert.match(stdout, /a text that belongs to one launch or one session, such as the args, the budget total and the tokens a budget\nhas spent/);
  });

  it('prints what docs/probe.md shows, for the measured report with one fact changed', async () => {
    const run = DOC_RUN_PATTERN.exec(await readFile(PROBE_DOC, 'utf8'))?.groups;
    const measured = JSON.parse(await readFile(MEASURED_REPORT, 'utf8'));
    const folder = await makeTemporaryFolder();

    assert.ok(run !== undefined, 'docs/probe.md shows no $ dwfb probe command');
    assert.equal(measured.result.facts['names: setTimeout id'], 'ok: number');
    measured.result.facts['names: setTimeout id'] = 'ok: object';
    await writeFile(join(folder, 'probe-report.json'), JSON.stringify(measured));
    assert.deepEqual(runCommand(run.args.split(' '), folder), { status: 1, stdout: run.output, stderr: '' });
  });

  it('is listed in the main usage between map and simulate', () => {
    assert.match(runCommand(['--help']).stdout, /\n {2}map [^]*\n {2}probe \(--out <file> \| --check <report>\)\n {35}Write a workflow script that returns facts about the runtime, or report\n {35}each fact[^]*\n {2}simulate /);
  });
});
