import assert from 'node:assert/strict';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { listMissingGlobalNames } from '../src/run-simulation.js';
import { DOC_FILE_PATTERN, SIMULATE_DOC, SIMULATE_DOC_FILES } from './support/doc-example-files.js';
import { FIXTURES } from './support/fixture-paths.js';
import { formatSavingScenarios } from './support/format-saving-scenarios.js';
import { runCommand } from './support/run-command.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';
import { BREAKS_STOP, writeBreaksFiles } from './support/write-breaks-files.js';

after(removeTemporaryFolders);

describe('dwfb simulate', () => {
  const META = "export const meta = { name: 'p', description: 'd' };\n";
  const SIMULATE_FIXTURES = join(FIXTURES, 'simulate');
  const DOC_RUN_PATTERN = /^\$ dwfb (?<args>simulate [^\n]*)\n(?<output>[^]*?)```$/gm;
  const USED_UP_MESSAGE = 'The list of key "review" holds 1 scripted return, which earlier calls used up, so it has none for call 2 (label "review"). Add a scripted return to the list';
  const NO_LABEL_MESSAGE = "No key of respond matches call 0 (no label). Add the key '', which matches a call with no label";
  const CLOCK_FINDING = 'clock.js:2:8 clock-unavailable The script uses Date.now, which throws in the runtime when called. Pass the time through args, or stamp the result after the workflow returns.';
  const SCENARIO_FILES = Object.freeze({
    'review.scenarios.js': "export default [\n  { name: 'passes', respond: { draft: 'the draft', review: { verdict: 'pass' } } },\n  { name: 'used up', respond: { draft: 'the draft', review: [{ verdict: 'fail' }] } },\n];\n",
    'answer.scenarios.js': "export default [\n  { name: 'answer died', expect: 'threw', respond: { answer: null } },\n  { name: 'answer given', expect: 'threw', respond: { answer: 'yes' } },\n];\n",
    'unlabeled.scenarios.js': "export default [\n  { name: 'no key', args: { calls: [null] }, respond: {} },\n  { name: 'empty list', args: { calls: [{ label: 'no label' }] }, respond: { '': [] } },\n];\n",
    'any.scenarios.js': "export default [{ name: 'first' }, { name: 'second' }];\n",
  });

  /**
   * @returns {Promise<string>} A new folder of an ES module package that holds the scripts and the scenarios
   *   files of these tests.
   */
  async function writeSimulateFolder() {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    for (const name of ['review-loop', 'call-each', 'reads-temporal']) await cp(join(SIMULATE_FIXTURES, `${name}.js`), join(folder, `${name}.js`));
    await writeFile(join(folder, 'answer.js'), `${META}const answer = await agent('Answer', { label: 'answer' });\nif (answer === null) throw new TypeError('The answer agent died');\nreturn answer;\n`);
    await writeFile(join(folder, 'clock.js'), `${META}return Date.now();\n`);
    await writeFile(join(folder, 'waits.js'), `${META}await new Promise(() => {});\n`);
    for (const [file, text] of Object.entries(SCENARIO_FILES)) await writeFile(join(folder, file), text);
    return folder;
  }

  it('prints a line per scenario for a return and a stop at a call with a label, then the counts, and exits 1 when one failed', async () => {
    const folder = await writeSimulateFolder();

    assert.deepEqual(runCommand(['simulate', 'review-loop.js', '--scenarios', 'review.scenarios.js'], folder), {
      status: 1,
      stdout: `review-loop.js passes: returned, 2 calls.\nFAILED review-loop.js used up: stopped at call 2 (label "review"): ${USED_UP_MESSAGE}, 3 calls.\n1 passed, 1 failed.\n`,
      stderr: '',
    });
    assert.deepEqual(runCommand(['simulate', 'review-loop.js', '--scenarios', 'review.scenarios.js', '--scenario', 'passes'], folder), {
      status: 0,
      stdout: 'review-loop.js passes: returned, 2 calls.\n1 passed, 0 failed.\n',
      stderr: '',
    });
  });

  it('prints the stop at a call whose scripted return breaks the schema of the call, and exits 1', async () => {
    const folder = await writeSimulateFolder();
    await writeBreaksFiles(folder);

    assert.deepEqual(runCommand(['simulate', 'check.js', '--scenarios', 'check.scenarios.js'], folder), {
      status: 1,
      stdout: `FAILED check.js no pass: ${BREAKS_STOP}, 1 call.\n0 passed, 1 failed.\n`,
      stderr: '',
    });
  });

  it('passes a scenario that expects threw when the script throws, and fails it when the script returns', async () => {
    const folder = await writeSimulateFolder();

    assert.deepEqual(runCommand(['simulate', 'answer.js', '--scenarios', 'answer.scenarios.js'], folder), {
      status: 1,
      stdout: 'answer.js answer died: threw TypeError: The answer agent died, 1 call.\nFAILED answer.js answer given: returned, 1 call.\n1 passed, 1 failed.\n',
      stderr: '',
    });
  });

  it('names a stop at a call with no label apart from a stop at a call labeled no label', async () => {
    const folder = await writeSimulateFolder();
    const emptyListMessage = 'The list of key "" is empty, so it has none for call 0 (label "no label"). Add a scripted return to the list';

    assert.deepEqual(runCommand(['simulate', 'call-each.js', '--scenarios', 'unlabeled.scenarios.js'], folder), {
      status: 1,
      stdout: `FAILED call-each.js no key: stopped at call 0 (no label): ${NO_LABEL_MESSAGE}, 1 call.\nFAILED call-each.js empty list: stopped at call 0 (label "no label"): ${emptyListMessage}, 1 call.\n0 passed, 2 failed.\n`,
      stderr: '',
    });
  });

  it('prints the findings of a refused script once, before its lines', async () => {
    const folder = await writeSimulateFolder();

    assert.deepEqual(runCommand(['simulate', 'clock.js', '--scenarios', 'any.scenarios.js'], folder), {
      status: 1,
      stdout: `${CLOCK_FINDING}\nFAILED clock.js first: refused, 0 calls.\nFAILED clock.js second: refused, 0 calls.\n0 passed, 2 failed.\n`,
      stderr: '',
    });
  });

  const definedName = listMissingGlobalNames().includes('Temporal') ? false : `Node ${process.version} defines Temporal`;
  it('prints a stop before the script runs with no call', { skip: definedName }, async () => {
    const folder = await writeSimulateFolder();
    const message = `The script reads Temporal, which the runtime defines and Node ${process.version} does not, so the simulation cannot run it. Run it on a Node that defines Temporal`;

    assert.deepEqual(runCommand(['simulate', 'reads-temporal.js', '--scenarios', 'any.scenarios.js', '--scenario', 'first'], folder), {
      status: 1,
      stdout: `FAILED reads-temporal.js first: stopped: ${message}, 0 calls.\n0 passed, 1 failed.\n`,
      stderr: '',
    });
  });

  it('prints a stop with no call for a script that waits on a promise that nothing settles, and exits 1', async () => {
    const folder = await writeSimulateFolder();
    const message = 'The script waits on a promise that nothing settles. A run of this script would not end';

    assert.deepEqual(runCommand(['simulate', 'waits.js', '--scenarios', 'any.scenarios.js', '--scenario', 'first'], folder), {
      status: 1,
      stdout: `FAILED waits.js first: stopped: ${message}, 0 calls.\n0 passed, 1 failed.\n`,
      stderr: '',
    });
  });

  it('prints a stop at the call after the 1000th with the call it names, and exits 1', async () => {
    const folder = await writeSimulateFolder();
    const message = 'The script made more than 1000 agent() calls, the cap the runtime puts on one workflow. Check the code that makes call 1000 (label "find")';
    await writeFile(join(folder, 'find-loop.js'), `${META}const bugs = [];\nwhile (bugs.length < 10) {\n  const found = await agent('Find bugs', { label: 'find', schema: { type: 'object' } });\n  bugs.push(...found.bugs);\n}\nreturn bugs;\n`);
    await writeFile(join(folder, 'find.scenarios.js'), "export default [{ name: 'no bugs', respond: { find: { bugs: [] } } }];\n");

    // The loop never ends without the cap, so the timeout fails the test rather than hang the suite.
    assert.deepEqual(runCommand(['simulate', 'find-loop.js', '--scenarios', 'find.scenarios.js'], folder, 60_000), {
      status: 1,
      stdout: `FAILED find-loop.js no bugs: stopped at call 1000 (label "find"): ${message}, 1001 calls.\n0 passed, 1 failed.\n`,
      stderr: '',
    });
  });

  it('writes each hidden character of a scenario name as its escape, in a result line and in a usage error', async () => {
    const folder = await writeSimulateFolder();
    await writeFile(join(folder, 'tab.scenarios.js'), "export default [{ name: 'a\\tb', expect: 'threw', respond: { answer: null } }];\n");

    assert.deepEqual(runCommand(['simulate', 'answer.js', '--scenarios', 'tab.scenarios.js'], folder), {
      status: 0,
      stdout: 'answer.js a\\u{0009}b: threw TypeError: The answer agent died, 1 call.\n1 passed, 0 failed.\n',
      stderr: '',
    });
    assert.deepEqual(runCommand(['simulate', 'answer.js', '--scenarios', 'tab.scenarios.js', '--scenario', 'x\ty'], folder), {
      status: 2,
      stdout: '',
      stderr: 'dwfb simulate: The scenarios file tab.scenarios.js holds no scenario named "x\\u{0009}y".\n',
    });
  });

  it('prints one JSON object with --json, with the trace of each simulation', async () => {
    const folder = await writeSimulateFolder();
    const { status, stdout, stderr } = runCommand(['simulate', 'answer.js', '--scenarios', 'answer.scenarios.js', '--json'], folder);
    const answerCall = { index: 0, label: 'answer', prompt: 'Answer', opts: { label: 'answer' }, group: null, phase: null };
    const traceHead = { script: 'answer.js', runtime: '2.1.332' };
    const traceTail = { childCalls: [], groups: [], phases: [], logs: [], events: [{ kind: 'call', index: 0 }] };

    assert.deepEqual({ status, stderr }, { status: 1, stderr: '' });
    assert.deepEqual(JSON.parse(stdout), {
      ok: false,
      runtime: '2.1.332',
      simulations: [
        {
          script: 'answer.js',
          scenario: 'answer died',
          expect: 'threw',
          passed: true,
          trace: { ...traceHead, scenario: 'answer died', end: { kind: 'threw', name: 'TypeError', message: 'The answer agent died', frames: [{ line: 3, column: 28 }] }, calls: [{ ...answerCall, returned: null }], ...traceTail },
        },
        {
          script: 'answer.js',
          scenario: 'answer given',
          expect: 'threw',
          passed: false,
          trace: { ...traceHead, scenario: 'answer given', end: { kind: 'returned', value: 'yes' }, calls: [{ ...answerCall, returned: 'yes' }], ...traceTail },
        },
      ],
    });
  });

  it('runs the out of each workflow of the config file that has scenarios, and skips the others with no line', async () => {
    const folder = await writeSimulateFolder();
    const config = "export default { workflows: [{ entry: 'clock.js', out: 'clock.js', validate: false }, { entry: 'answer.js', out: 'dist/answer.js', scenarios: 'answer.scenarios.js' }] };\n";
    const expected = { status: 1, stdout: 'dist/answer.js answer died: threw TypeError: The answer agent died, 1 call.\nFAILED dist/answer.js answer given: returned, 1 call.\n1 passed, 1 failed.\n', stderr: '' };
    await mkdir(join(folder, 'dist'));
    await cp(join(folder, 'answer.js'), join(folder, 'dist', 'answer.js'));
    await writeFile(join(folder, 'dwfb.config.js'), config);
    await writeFile(join(folder, 'other.config.js'), config);

    assert.deepEqual(runCommand(['simulate'], folder), expected);
    await rm(join(folder, 'dwfb.config.js'));
    assert.deepEqual(runCommand(['simulate', '--config', 'other.config.js'], folder), expected);
  });

  it('runs a named script with no --scenarios against the scenarios of the config workflow whose out is the script', async () => {
    const folder = await writeSimulateFolder();
    const config = "export default { workflows: [{ entry: 'clock.js', out: 'clock.js', validate: false }, { entry: 'answer.js', out: 'dist/answer.js', scenarios: 'answer.scenarios.js' }] };\n";
    const expected = { status: 1, stdout: 'dist/answer.js answer died: threw TypeError: The answer agent died, 1 call.\nFAILED dist/answer.js answer given: returned, 1 call.\n1 passed, 1 failed.\n', stderr: '' };
    await mkdir(join(folder, 'dist'));
    await cp(join(folder, 'answer.js'), join(folder, 'dist', 'answer.js'));
    await writeFile(join(folder, 'dwfb.config.js'), config);
    await writeFile(join(folder, 'other.config.js'), config);

    assert.deepEqual(runCommand(['simulate', 'dist/answer.js'], folder), expected);
    await rm(join(folder, 'dwfb.config.js'));
    assert.deepEqual(runCommand(['simulate', 'dist/answer.js', '--config', 'other.config.js'], folder), expected);
  });

  it('loads a scenarios file once, so its top-level state carries over to a later workflow that names the same file', async () => {
    const folder = await writeSimulateFolder();
    const scenarios = "let calls = 0;\nexport default [{ name: 'first answer', respond: { answer: () => { calls += 1; return calls === 1 ? 'yes' : null; } } }];\n";
    const config = "export default { workflows: [{ entry: 'answer.js', out: 'answer.js', scenarios: 'counted.scenarios.js' }, { entry: 'answer.js', out: 'dist/answer.js', scenarios: 'counted.scenarios.js' }] };\n";
    await mkdir(join(folder, 'dist'));
    await cp(join(folder, 'answer.js'), join(folder, 'dist', 'answer.js'));
    await writeFile(join(folder, 'counted.scenarios.js'), scenarios);
    await writeFile(join(folder, 'dwfb.config.js'), config);

    assert.deepEqual(runCommand(['simulate'], folder), {
      status: 1,
      stdout: 'answer.js first answer: returned, 1 call.\nFAILED dist/answer.js first answer: threw TypeError: The answer agent died, 1 call.\n1 passed, 1 failed.\n',
      stderr: '',
    });
  });

  it('runs every scenario against the text it read first when the script is saved during the first simulation', async () => {
    const folder = await writeSimulateFolder();
    await writeFile(join(folder, 'saved.js'), `${META}await agent('Run.', { label: 'work' });\nreturn { status: 'done' };\n`);
    await writeFile(join(folder, 'saved.scenarios.js'), formatSavingScenarios('saved'));

    const { status, stdout, stderr } = runCommand(['simulate', 'saved.js', '--scenarios', 'saved.scenarios.js', '--json'], folder);

    assert.deepEqual({ status, stderr }, { status: 0, stderr: '' });
    assert.deepEqual(JSON.parse(stdout).simulations.map(({ trace }) => [trace.calls[0].label, trace.end.value.status]), [['work', 'done'], ['work', 'done']]);
    assert.match(await readFile(join(folder, 'saved.js'), 'utf8'), /'audit'/);
  });

  it('loads a scenarios file that waits on a timer', async () => {
    const folder = await writeSimulateFolder();
    await writeFile(join(folder, 'slow.scenarios.js'), "await new Promise((resolve) => { setTimeout(resolve, 50); });\nexport { default } from './answer.scenarios.js';\n");

    assert.deepEqual(runCommand(['simulate', 'answer.js', '--scenarios', 'slow.scenarios.js'], folder), runCommand(['simulate', 'answer.js', '--scenarios', 'answer.scenarios.js'], folder));
  });

  it('exits 2 and prints no result for each usage error', async () => {
    const folder = await writeSimulateFolder();
    const noScenarioFolder = await makeTemporaryFolder();
    await writeFile(join(folder, 'syntax.scenarios.js'), "export default [{ name: 'a' ,, }];\n");
    await writeFile(join(folder, 'waits.scenarios.js'), "await new Promise(() => {});\nexport default [{ name: 'a' }];\n");
    await writeFile(join(folder, 'cycle.scenarios.js'), "const { answers } = await import('./cycle-answers.js');\nexport default answers;\n");
    await writeFile(join(folder, 'cycle-answers.js'), "import './cycle.scenarios.js';\nexport const answers = [{ name: 'a' }];\n");
    await writeFile(join(folder, 'unknown.scenarios.js'), "export default [{ name: 'a', expects: 'threw' }];\n");
    await writeFile(join(folder, 'twice.scenarios.js'), "export default [{ name: 'a' }, { name: 'a' }];\n");
    await writeFile(join(folder, 'throws.scenarios.js'), "export default [{ name: 'a', respond: () => { throw new Error('No answer written'); } }];\n");
    await writeFile(join(noScenarioFolder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(noScenarioFolder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'a.js' }] };\n");
    await writeFile(join(noScenarioFolder, 'missing-out.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'dist/a.js', scenarios: 's.js' }] };\n");
    await writeFile(join(noScenarioFolder, 'missing-scenarios.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'a.js', scenarios: 's.js' }] };\n");
    await writeFile(join(noScenarioFolder, 'a.js'), `${META}return 1;\n`);
    const cases = [
      [folder, ['simulate', ''], /^dwfb simulate: Name one workflow script\.\n\nUsage: dwfb simulate/],
      [folder, ['simulate', '--config', ''], /^dwfb simulate: Name the config file with --config <path>\.\n\nUsage: dwfb simulate/],
      [folder, ['simulate', 'answer.js'], /^dwfb simulate: No config file dwfb\.config\.js or dwfb\.config\.mjs exists here, so name the scenarios file with --scenarios <file>\.\n$/],
      [noScenarioFolder, ['simulate', 'b.js'], /^dwfb simulate: The config file dwfb\.config\.js has no workflow whose out is b\.js, so name the scenarios file with --scenarios <file>\.\n$/],
      [noScenarioFolder, ['simulate', 'a.js'], /^dwfb simulate: The workflow whose entry is a\.js has no scenarios, so name the scenarios file with --scenarios <file>\.\n$/],
      [folder, ['simulate', '--scenarios', 'answer.scenarios.js'], /^dwfb simulate: Name the script that --scenarios simulates\.\n\nUsage: dwfb simulate/],
      [folder, ['simulate', '--scenario', 'a'], /^dwfb simulate: Name the script that --scenario simulates\.\n\nUsage: dwfb simulate/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'answer.scenarios.js', '--config', 'dwfb.config.js'], /^dwfb simulate: Name --scenarios or --config, not both, since a named scenarios file needs no config file\.\n\nUsage: dwfb simulate/],
      [folder, ['simulate', 'answer.js', 'clock.js', '--scenarios', 'answer.scenarios.js'], /^dwfb simulate: Name one workflow script\.\n/],
      [folder, ['simulate', 'answer.js', '--scenarios', ''], /^dwfb simulate: Name the scenarios file with --scenarios <file>\.\n/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'answer.scenarios.js', '--verbose'], /^dwfb simulate: Unknown option '--verbose'[^]*\n\nUsage: dwfb simulate/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'answer.scenarios.js', '--scenario', ''], /^dwfb simulate: Name the scenario with --scenario <name>\.\n/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'answer.scenarios.js', '--scenario', 'other'], /^dwfb simulate: The scenarios file answer\.scenarios\.js holds no scenario named "other"\.\n$/],
      [folder, ['simulate', 'missing.js', '--scenarios', 'answer.scenarios.js'], /^dwfb simulate: The script file missing\.js does not exist\.\n$/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'missing.js'], /^dwfb simulate: The scenarios file missing\.js does not exist\.\n$/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'syntax.scenarios.js'], /^dwfb simulate: The scenarios file syntax\.scenarios\.js does not load\. syntax\.scenarios\.js:1:30 Unexpected token\.\n$/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'waits.scenarios.js'], /^dwfb simulate: The scenarios file waits\.scenarios\.js does not load\. It or a file it imports waits on a promise that nothing settles\.\n$/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'cycle.scenarios.js', '--json'], /^dwfb simulate: The scenarios file cycle\.scenarios\.js does not load\. It or a file it imports waits on a promise that nothing settles\.\n$/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'unknown.scenarios.js'], /^dwfb simulate: Scenario 1 of the scenarios file unknown\.scenarios\.js has an unknown key expects\.\n$/],
      [folder, ['simulate', 'answer.js', '--scenarios', 'twice.scenarios.js'], /^dwfb simulate: Scenarios 1 and 2 of the scenarios file twice\.scenarios\.js are both named "a"\.\n$/],
      [
        folder,
        ['simulate', 'answer.js', '--scenarios', 'throws.scenarios.js'],
        /^dwfb simulate: The simulation of answer\.js with the scenario "a" of throws\.scenarios\.js cannot run\. The scenario's respond threw at call 0 \(label "answer"\)\. No answer written\.\n$/,
      ],
      [folder, ['simulate'], /^dwfb simulate: No config file dwfb\.config\.js or dwfb\.config\.mjs exists here, so name a script and --scenarios <file>, or name a config file with --config <path>\.\n$/],
      [noScenarioFolder, ['simulate'], /^dwfb simulate: The config file dwfb\.config\.js has no workflow with scenarios, so give a workflow scenarios, or name a script and --scenarios <file>\.\n$/],
      [noScenarioFolder, ['simulate', '--config', 'missing-out.config.js'], /^dwfb simulate: The out file dist\/a\.js of the workflow whose entry is a\.js does not exist, so run dwfb build a\.js --config missing-out\.config\.js\.\n$/],
      [noScenarioFolder, ['simulate', 'dist/a.js', '--config', 'missing-out.config.js'], /^dwfb simulate: The out file dist\/a\.js of the workflow whose entry is a\.js does not exist, so run dwfb build a\.js --config missing-out\.config\.js\.\n$/],
      [noScenarioFolder, ['simulate', '--config', 'missing-scenarios.config.js'], /^dwfb simulate: The scenarios of the workflow whose entry is a\.js cannot load\. The scenarios file s\.js does not exist\.\n$/],
      [noScenarioFolder, ['simulate', 'a.js', '--config', 'missing-scenarios.config.js'], /^dwfb simulate: The scenarios of the workflow whose entry is a\.js cannot load\. The scenarios file s\.js does not exist\.\n$/],
    ];

    for (const [cwd, args, message] of cases) {
      const { status, stdout, stderr } = runCommand(args, cwd);
      assert.deepEqual({ status, stdout }, { status: 2, stdout: '' }, args.join(' '));
      assert.match(stderr, message, args.join(' '));
    }
  });

  it('loads the example scenarios files of docs/simulate.md, and each example script passes with its file as the doc shows', async () => {
    const doc = await readFile(SIMULATE_DOC, 'utf8');
    const exampleFiles = [...doc.matchAll(DOC_FILE_PATTERN)].map((match) => match.groups);
    const runs = [...doc.matchAll(DOC_RUN_PATTERN)].map((match) => match.groups);
    const folder = await makeTemporaryFolder();

    assert.deepEqual(exampleFiles.map(({ path }) => path), SIMULATE_DOC_FILES);
    assert.equal(runs.length, 2, 'docs/simulate.md shows an example of agent() calls and one of a child call');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    for (const { path, code } of exampleFiles) {
      await mkdir(join(folder, dirname(path)), { recursive: true });
      await writeFile(join(folder, path), code);
    }
    for (const { args, output } of runs) assert.deepEqual(runCommand(args.split(' '), folder), { status: 0, stdout: output, stderr: '' }, args);
  });

  it('prints its usage for simulate --help, and the main usage lists it', () => {
    const { status, stdout } = runCommand(['simulate', '--help']);

    assert.equal(status, 0);
    assert.match(stdout, /^Usage: dwfb simulate \[<script>\] \[--scenarios <file>\] \[options\]\n[^]*\n {2}--scenario <name> {4}Run only the scenario of this name\.\n/);
    assert.match(runCommand(['--help']).stdout, /\n {2}simulate \[<script>\] \[--scenarios <file>\]\n {35}Run a workflow script/);
  });
});
