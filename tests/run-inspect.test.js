import assert from 'node:assert/strict';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { DOC_FILE_PATTERN, SIMULATE_DOC } from './support/doc-example-files.js';
import { runCommand } from './support/run-command.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';
import { BREAKS_STOP, writeBreaksFiles } from './support/write-breaks-files.js';

after(removeTemporaryFolders);

describe('dwfb inspect', () => {
  const META = "export const meta = { name: 'p', description: 'd' };\n";
  const EVENTS_SCRIPT = [
    META,
    "phase('Plan');\n",
    "log('plans\\tstart\\nnow');\n",
    "await parallel([() => agent('Plan A', { label: 'plan' }), () => agent('Plan B\\n', { label: 'plan', phase: 'Side' })]);\n",
    "await pipeline(['x'], (item) => agent(`Draft ${item}`), () => agent('Check', { label: 'check', schema: { type: 'object' } }));\n",
    "return await agent('Judge', { label: 'judge', schema: { type: 'object' } });\n",
  ].join('');
  const EVENTS_SCENARIOS = [
    'export default [\n',
    "  { name: 'judged', respond: { plan: 'the plan', '': 'draft', check: null, judge: { verdict: 'pass' } } },\n",
    "  { name: 'no draft', respond: { plan: 'the plan' } },\n",
    '];\n',
  ].join('');
  const NO_DRAFT_MESSAGE = "No key of respond matches call 2 (no label). Add the key '', which matches a call with no label";
  const PLAN_CALL_LINES = [
    'call 0 (label "plan"): phase "Plan", parallel 0 item 0, prompt of 6 characters, returned a string of 8 characters.\n',
    'call 1 (label "plan"): phase "Side", parallel 0 item 1, prompt of 7 characters, returned a string of 8 characters.\n',
  ].join('');
  const EVENT_HEAD_LINES = 'phase "Plan"\nlog plans\\u{0009}start\\u{000A}now\n';
  const CHILD_STOP_MESSAGE = "No key of children matches child call 3 (name \"stop\"). Add a key that the target ends with, or the key ''";
  const CLOCK_FINDING = 'clock.js:2:8 clock-unavailable The script uses Date.now, which throws in the runtime when called. Pass the time through args, or stamp the result after the workflow returns.';
  const INSPECT_DOC = new URL('../docs/inspect.md', import.meta.url);
  const DOC_RUN_PATTERN = /^\$ dwfb (?<args>inspect [^\n]*)\n(?<output>[^]*?)```$/gm;
  const ARGUMENT_PATTERN = /"(?<quoted>[^"]*)"|(?<bare>\S+)/g;

  /**
   * @returns {Promise<string>} A new folder of an ES module package that holds the scripts and the scenarios
   *   files of these tests.
   */
  async function writeInspectFolder() {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'events.js'), EVENTS_SCRIPT);
    await writeFile(join(folder, 'events.scenarios.js'), EVENTS_SCENARIOS);
    await writeFile(join(folder, 'answer.js'), `${META}const answer = await agent('Answer', { label: 'answer' });\nif (answer === null) throw new TypeError('The answer agent died');\nreturn answer;\n`);
    await writeFile(join(folder, 'answer.scenarios.js'), "export default [{ name: 'answer died', respond: { answer: null } }];\n");
    await writeFile(join(folder, 'clock.js'), `${META}return Date.now();\n`);
    return folder;
  }

  /**
   * Writes children.js, whose child calls get a string, a number and a thrown error, and then stop, with
   * children.scenarios.js.
   * @param {string} folder
   */
  async function writeChildrenFiles(folder) {
    const script = [
      META,
      "await workflow('text');\n",
      "await workflow({ scriptPath: './n.js' }, { n: 1 });\n",
      "try { await workflow('fails', 1n); } catch {}\n",
      "await workflow('stop');\n",
    ].join('');
    const scenarios = "export default [{ name: 'children', children: { text: { returns: 'abc' }, 'n.js': { returns: 2 }, fails: { throws: { name: 'TypeError', message: 'no\\tdocs' } } } }];\n";
    await writeFile(join(folder, 'children.js'), script);
    await writeFile(join(folder, 'children.scenarios.js'), scenarios);
  }

  it('prints how the simulation ended with no FAILED mark, then one line per event in the order the script made them', async () => {
    const folder = await writeInspectFolder();

    assert.deepEqual(runCommand(['inspect', 'events.js', '--scenarios', 'events.scenarios.js', '--scenario', 'judged'], folder), {
      status: 0,
      stdout: [
        'events.js judged: returned, 5 calls.\n',
        EVENT_HEAD_LINES,
        PLAN_CALL_LINES,
        'call 2 (no label): phase "Plan", pipeline 1 item 0 stage 0, prompt of 7 characters, returned a string of 5 characters.\n',
        'call 3 (label "check"): phase "Plan", pipeline 1 item 0 stage 1, prompt of 5 characters, returned null.\n',
        'call 4 (label "judge"): phase "Plan", prompt of 5 characters, returned an object.\n',
      ].join(''),
      stderr: '',
    });
  });

  it('prints no return for the call a simulation stopped at, and exits 0', async () => {
    const folder = await writeInspectFolder();

    assert.deepEqual(runCommand(['inspect', 'events.js', '--scenarios', 'events.scenarios.js', '--scenario', 'no draft'], folder), {
      status: 0,
      stdout: [
        `events.js no draft: stopped at call 2 (no label): ${NO_DRAFT_MESSAGE}, 3 calls.\n`,
        EVENT_HEAD_LINES,
        PLAN_CALL_LINES,
        'call 2 (no label): phase "Plan", pipeline 1 item 0 stage 0, prompt of 7 characters, no return.\n',
      ].join(''),
      stderr: '',
    });
  });

  it('prints the stop at a call whose scripted return breaks the schema of the call', async () => {
    const folder = await writeInspectFolder();
    await writeBreaksFiles(folder);

    assert.deepEqual(runCommand(['inspect', 'check.js', '--scenarios', 'check.scenarios.js'], folder), {
      status: 0,
      stdout: `check.js no pass: ${BREAKS_STOP}, 1 call.\ncall 0 (label "check"): prompt of 6 characters, no return.\n`,
      stderr: '',
    });
  });

  it('prints one call in full with --call, and adds a line end only to a prompt or a string return that ends with none', async () => {
    const folder = await writeInspectFolder();
    const args = ['inspect', 'events.js', '--scenarios', 'events.scenarios.js', '--scenario', 'judged', '--call'];

    assert.deepEqual(runCommand([...args, '0'], folder), {
      status: 0,
      stdout: 'call 0 (label "plan") of events.js judged\nphase: "Plan"\ngroup: parallel 0, item 0 of 2\noptions:\n{\n  "label": "plan"\n}\nprompt of 6 characters:\nPlan A\nreturned a string of 8 characters:\nthe plan\n',
      stderr: '',
    });
    assert.deepEqual(runCommand([...args, '1'], folder), {
      status: 0,
      stdout: 'call 1 (label "plan") of events.js judged\nphase: "Side"\ngroup: parallel 0, item 1 of 2\noptions:\n{\n  "label": "plan",\n  "phase": "Side"\n}\nprompt of 7 characters:\nPlan B\nreturned a string of 8 characters:\nthe plan\n',
      stderr: '',
    });
    assert.deepEqual(runCommand([...args, '3'], folder), {
      status: 0,
      stdout: 'call 3 (label "check") of events.js judged\nphase: "Plan"\ngroup: pipeline 1, item 0 of 1, stage 1 of 2\noptions:\n{\n  "label": "check",\n  "schema": {\n    "type": "object"\n  }\n}\nprompt of 5 characters:\nCheck\nreturned: null, an agent that died\n',
      stderr: '',
    });
    assert.deepEqual(runCommand([...args, '4'], folder), {
      status: 0,
      stdout: 'call 4 (label "judge") of events.js judged\nphase: "Plan"\ngroup: none\noptions:\n{\n  "label": "judge",\n  "schema": {\n    "type": "object"\n  }\n}\nprompt of 5 characters:\nJudge\nreturned:\n{\n  "verdict": "pass"\n}\n',
      stderr: '',
    });
  });

  it('prints an empty prompt or string return apart from one of a line end, with --call', async () => {
    const folder = await writeInspectFolder();
    await writeFile(join(folder, 'ends.js'), `${META}await agent('', { label: 'empty' });\nawait agent('\\n', { label: 'line end' });\nreturn 'done';\n`);
    await writeFile(join(folder, 'ends.scenarios.js'), "export default [{ name: 'ends', respond: { empty: '', 'line end': '\\n' } }];\n");
    const args = ['inspect', 'ends.js', '--scenarios', 'ends.scenarios.js', '--call'];
    const empty = runCommand([...args, '0'], folder);
    const lineEnd = runCommand([...args, '1'], folder);

    assert.deepEqual(empty, {
      status: 0,
      stdout: 'call 0 (label "empty") of ends.js ends\nphase: none\ngroup: none\noptions:\n{\n  "label": "empty"\n}\nprompt of 0 characters:\n\nreturned a string of 0 characters:\n\n',
      stderr: '',
    });
    assert.deepEqual(lineEnd, {
      status: 0,
      stdout: 'call 1 (label "line end") of ends.js ends\nphase: none\ngroup: none\noptions:\n{\n  "label": "line end"\n}\nprompt of 1 character:\n\nreturned a string of 1 character:\n\n',
      stderr: '',
    });
    assert.notEqual(empty.stdout.slice(empty.stdout.indexOf('prompt')), lineEnd.stdout.slice(lineEnd.stdout.indexOf('prompt')));
  });

  it('prints a call made after the script settled that got no scripted return as no return, in the events and in full', async () => {
    const folder = await writeInspectFolder();
    await writeFile(join(folder, 'late.js'), `${META}Promise.resolve().then(() => agent('Late', { label: 'late' }));\nreturn 'done';\n`);
    const args = ['inspect', 'late.js', '--scenarios', 'answer.scenarios.js'];

    assert.deepEqual(runCommand(args, folder), {
      status: 0,
      stdout: 'late.js answer died: returned, 1 call.\ncall 0 (label "late"): prompt of 4 characters, no return.\n',
      stderr: '',
    });
    assert.deepEqual(runCommand([...args, '--call', '0'], folder), {
      status: 0,
      stdout: 'call 0 (label "late") of late.js answer died\nphase: none\ngroup: none\noptions:\n{\n  "label": "late"\n}\nprompt of 4 characters:\nLate\nno return, since the script had settled and the scenario holds no usable scripted return for this call\n',
      stderr: '',
    });
  });

  it('prints a call made after the script settled past the cap as no return, with --call', async () => {
    const folder = await writeInspectFolder();
    await writeFile(join(folder, 'cap.js'), `${META}for (let index = 0; index < 1000; index += 1) await agent('x');\nPromise.resolve().then(() => agent('Late', { label: 'late' }));\nreturn 'done';\n`);
    await writeFile(join(folder, 'cap.scenarios.js'), "export default [{ name: 'cap', respond: { '': 'any' } }];\n");

    assert.deepEqual(runCommand(['inspect', 'cap.js', '--scenarios', 'cap.scenarios.js', '--call', '1000'], folder), {
      status: 0,
      stdout: 'call 1000 (label "late") of cap.js cap\nphase: none\ngroup: none\noptions:\n{\n  "label": "late"\n}\nprompt of 4 characters:\nLate\nno return, since the script had settled and the call came after the cap of 1000 agent() calls\n',
      stderr: '',
    });
  });

  it('prints the stop in place of the return for the call a simulation stopped at, and the options line of a call with none', async () => {
    const folder = await writeInspectFolder();

    assert.deepEqual(runCommand(['inspect', 'events.js', '--scenarios', 'events.scenarios.js', '--scenario', 'no draft', '--call', '2'], folder), {
      status: 0,
      stdout: `call 2 (no label) of events.js no draft\nphase: "Plan"\ngroup: pipeline 1, item 0 of 1, stage 0 of 2\noptions: none, or options that JSON cannot hold\nprompt of 7 characters:\nDraft x\nstopped: ${NO_DRAFT_MESSAGE}\n`,
      stderr: '',
    });
  });

  it('prints that options line also for a call whose options JSON cannot hold', async () => {
    const folder = await writeInspectFolder();
    await writeFile(join(folder, 'big.js'), `${META}return await agent('A', { label: 'a', count: 1n });\n`);
    await writeFile(join(folder, 'big.scenarios.js'), "export default [{ name: 'big', respond: { a: 'y' } }];\n");

    assert.deepEqual(runCommand(['inspect', 'big.js', '--scenarios', 'big.scenarios.js', '--call', '0'], folder), {
      status: 0,
      stdout: 'call 0 (label "a") of big.js big\nphase: none\ngroup: none\noptions: none, or options that JSON cannot hold\nprompt of 1 character:\nA\nreturned a string of 1 character:\ny\n',
      stderr: '',
    });
  });

  it('takes the one scenario of a scenarios file with no --scenario, and exits 0 for a simulation that threw', async () => {
    const folder = await writeInspectFolder();

    assert.deepEqual(runCommand(['inspect', 'answer.js', '--scenarios', 'answer.scenarios.js'], folder), {
      status: 0,
      stdout: 'answer.js answer died: threw TypeError: The answer agent died, 1 call.\ncall 0 (label "answer"): prompt of 6 characters, returned null.\n',
      stderr: '',
    });
  });

  it('counts 1 character in the singular, for a prompt and for a string return', async () => {
    const folder = await writeInspectFolder();
    await writeFile(join(folder, 'one.js'), `${META}return await agent('A');\n`);
    await writeFile(join(folder, 'one.scenarios.js'), "export default [{ name: 'one', respond: { '': 'y' } }];\n");

    assert.deepEqual(runCommand(['inspect', 'one.js', '--scenarios', 'one.scenarios.js'], folder), {
      status: 0,
      stdout: 'one.js one: returned, 1 call.\ncall 0 (no label): prompt of 1 character, returned a string of 1 character.\n',
      stderr: '',
    });
  });

  it('prints one JSON object with --json, for the events and for one call', async () => {
    const folder = await writeInspectFolder();
    const args = ['inspect', 'answer.js', '--scenarios', 'answer.scenarios.js', '--json'];
    const head = { ok: true, script: 'answer.js', scenario: 'answer died', runtime: '2.1.332', end: { kind: 'threw', name: 'TypeError', message: 'The answer agent died', frames: [{ line: 3, column: 28 }] }, callCount: 1 };
    const events = runCommand(args, folder);
    const call = runCommand([...args, '--call', '0'], folder);

    assert.deepEqual({ status: events.status, stderr: events.stderr }, { status: 0, stderr: '' });
    assert.deepEqual(JSON.parse(events.stdout), {
      ...head,
      events: [{ kind: 'call', index: 0, label: 'answer', phase: null, group: null, promptLength: 6, returnedType: 'null', returnedLength: null }],
    });
    assert.deepEqual({ status: call.status, stderr: call.stderr }, { status: 0, stderr: '' });
    assert.deepEqual(JSON.parse(call.stdout), {
      ...head,
      call: { index: 0, label: 'answer', phase: null, group: null, opts: { label: 'answer' }, prompt: 'Answer', returned: null },
    });
  });

  it('prints one line per child call, for each target form and each kind of outcome', async () => {
    const folder = await writeInspectFolder();
    await writeChildrenFiles(folder);

    assert.deepEqual(runCommand(['inspect', 'children.js', '--scenarios', 'children.scenarios.js'], folder), {
      status: 0,
      stdout: [
        `children.js children: stopped at child call 3 (name "stop"): ${CHILD_STOP_MESSAGE}, 0 calls.\n`,
        'child call 0 (name "text"): returned a string of 3 characters.\n',
        'child call 1 (scriptPath "./n.js"): returned a number.\n',
        'child call 2 (name "fails"): threw TypeError: no\\u{0009}docs.\n',
        'child call 3 (name "stop"): no outcome.\n',
      ].join(''),
      stderr: '',
    });
  });

  it('prints one child call in full with --child: its target, its args and its outcome', async () => {
    const folder = await writeInspectFolder();
    await writeChildrenFiles(folder);
    const args = ['inspect', 'children.js', '--scenarios', 'children.scenarios.js', '--child'];

    assert.deepEqual(runCommand([...args, '0'], folder), {
      status: 0,
      stdout: 'child call 0 (name "text") of children.js children\nargs: none\nreturned a string of 3 characters:\nabc\n',
      stderr: '',
    });
    assert.deepEqual(runCommand([...args, '1'], folder), {
      status: 0,
      stdout: 'child call 1 (scriptPath "./n.js") of children.js children\nargs:\n{\n  "n": 1\n}\nreturned:\n2\n',
      stderr: '',
    });
    assert.deepEqual(runCommand([...args, '2'], folder), {
      status: 0,
      stdout: 'child call 2 (name "fails") of children.js children\nargs: null, or args that JSON cannot hold\nthrew TypeError: no\\u{0009}docs\n',
      stderr: '',
    });
    assert.deepEqual(runCommand([...args, '3'], folder), {
      status: 0,
      stdout: `child call 3 (name "stop") of children.js children\nargs: none\nstopped: ${CHILD_STOP_MESSAGE}\n`,
      stderr: '',
    });
  });

  it('prints a child event and a child call in full as JSON with --json', async () => {
    const folder = await writeInspectFolder();
    await writeChildrenFiles(folder);
    const args = ['inspect', 'children.js', '--scenarios', 'children.scenarios.js', '--json'];
    const events = runCommand(args, folder);
    const childCall = runCommand([...args, '--child', '1'], folder);

    assert.deepEqual({ status: events.status, stderr: events.stderr }, { status: 0, stderr: '' });
    assert.deepEqual(JSON.parse(events.stdout).events, [
      { kind: 'child', index: 0, name: 'text', scriptPath: null, outcomeType: 'returned', returnedType: 'string', returnedLength: 3, thrown: null },
      { kind: 'child', index: 1, name: null, scriptPath: './n.js', outcomeType: 'returned', returnedType: 'number', returnedLength: null, thrown: null },
      { kind: 'child', index: 2, name: 'fails', scriptPath: null, outcomeType: 'threw', returnedType: null, returnedLength: null, thrown: { name: 'TypeError', message: 'no\tdocs' } },
      { kind: 'child', index: 3, name: 'stop', scriptPath: null, outcomeType: 'none', returnedType: null, returnedLength: null, thrown: null },
    ]);
    assert.deepEqual({ status: childCall.status, stderr: childCall.stderr }, { status: 0, stderr: '' });
    assert.deepEqual(JSON.parse(childCall.stdout), {
      ok: true,
      script: 'children.js',
      scenario: 'children',
      runtime: '2.1.332',
      end: { kind: 'stopped', reason: 'child-unanswered', message: CHILD_STOP_MESSAGE, childCall: 3 },
      callCount: 0,
      childCall: { index: 1, name: null, scriptPath: './n.js', args: { n: 1 }, outcome: { kind: 'returned', value: 2 } },
    });
  });

  it('prints the findings of a refused script and how it ended, with or without --call, and exits 1', async () => {
    const folder = await writeInspectFolder();
    const args = ['inspect', 'clock.js', '--scenarios', 'answer.scenarios.js'];
    const expected = { status: 1, stdout: `${CLOCK_FINDING}\nclock.js answer died: refused, 0 calls.\n`, stderr: '' };
    const json = runCommand([...args, '--json'], folder);

    assert.deepEqual(runCommand(args, folder), expected);
    assert.deepEqual(runCommand([...args, '--call', '0'], folder), expected);
    assert.deepEqual({ status: json.status, stderr: json.stderr }, { status: 1, stderr: '' });
    assert.equal(JSON.parse(json.stdout).ok, false);
    assert.deepEqual(JSON.parse(json.stdout).events, []);
  });

  it('names how a simulation that stopped before its first call ended in the usage error for --call, and exits 2', async () => {
    const folder = await writeInspectFolder();
    await writeFile(join(folder, 'waits.js'), `${META}await new Promise(() => {});\n`);
    const message = 'The script waits on a promise that nothing settles. A run of this script would not end';

    assert.deepEqual(runCommand(['inspect', 'waits.js', '--scenarios', 'answer.scenarios.js', '--call', '0'], folder), {
      status: 2,
      stdout: '',
      stderr: `dwfb inspect: The simulation made no call, and it ended as stopped: ${message}.\n`,
    });
  });

  it('names how a simulation that returned with no call ended in the usage error for --call, and exits 2', async () => {
    const folder = await writeInspectFolder();
    await writeFile(join(folder, 'none.js'), `${META}return 1;\n`);

    assert.deepEqual(runCommand(['inspect', 'none.js', '--scenarios', 'answer.scenarios.js', '--call', '0', '--json'], folder), {
      status: 2,
      stdout: '',
      stderr: 'dwfb inspect: The simulation made no call, and it ended as returned.\n',
    });
  });

  it('reads the scenarios file of the config workflow whose out is the script when no --scenarios names one', async () => {
    const folder = await writeInspectFolder();
    const config = "export default { workflows: [{ entry: 'answer.js', out: 'dist/answer.js', scenarios: 'answer.scenarios.js' }] };\n";
    const expected = { status: 0, stdout: 'dist/answer.js answer died: threw TypeError: The answer agent died, 1 call.\ncall 0 (label "answer"): prompt of 6 characters, returned null.\n', stderr: '' };
    await mkdir(join(folder, 'dist'));
    await cp(join(folder, 'answer.js'), join(folder, 'dist', 'answer.js'));
    await writeFile(join(folder, 'dwfb.config.js'), config);
    await writeFile(join(folder, 'other.config.js'), config);

    assert.deepEqual(runCommand(['inspect', 'dist/answer.js'], folder), expected);
    await rm(join(folder, 'dwfb.config.js'));
    assert.deepEqual(runCommand(['inspect', 'dist/answer.js', '--config', 'other.config.js'], folder), expected);
  });

  it('exits 2 and prints no result for each usage error', async () => {
    const folder = await writeInspectFolder();
    const configFolder = await makeTemporaryFolder();
    await writeFile(join(configFolder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(configFolder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'a.js' }] };\n");
    await writeFile(join(configFolder, 'missing-out.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'dist/a.js', scenarios: 's.js' }] };\n");
    await writeFile(join(configFolder, 'a.js'), `${META}return 1;\n`);
    await writeFile(join(folder, 'tab.scenarios.js'), "export default [{ name: 'a\\tb' }, { name: 'c' }];\n");
    await writeChildrenFiles(folder);
    const scenariosArgs = ['inspect', 'events.js', '--scenarios', 'events.scenarios.js'];
    const cases = [
      [folder, ['inspect'], /^dwfb inspect: Name one workflow script\.\n\nUsage: dwfb inspect/],
      [folder, ['inspect', ''], /^dwfb inspect: Name one workflow script\.\n\nUsage: dwfb inspect/],
      [folder, ['inspect', 'events.js', 'answer.js'], /^dwfb inspect: Name one workflow script\.\n\nUsage: dwfb inspect/],
      [folder, ['inspect', 'events.js', '--verbose'], /^dwfb inspect: Unknown option '--verbose'[^]*\n\nUsage: dwfb inspect/],
      [folder, ['inspect', 'events.js', '--scenarios', ''], /^dwfb inspect: Name the scenarios file with --scenarios <file>\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', ''], /^dwfb inspect: Name the scenario with --scenario <name>\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--call', ''], /^dwfb inspect: Name the call with --call <index>\.\n\nUsage: dwfb inspect/],
      [folder, ['inspect', 'events.js', '--config', ''], /^dwfb inspect: Name the config file with --config <path>\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', 'judged', '--call', '1.5'], /^dwfb inspect: The call "1\.5" is not a whole number written in digits\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', 'judged', '--call=-1'], /^dwfb inspect: The call "-1" is not a whole number written in digits\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', 'judged', '--call', '1\t'], /^dwfb inspect: The call "1\\u\{0009\}" is not a whole number written in digits\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', 'judged', '--call', '5'], /^dwfb inspect: The simulation made 5 calls, so name a call from 0 to 4\.\n$/],
      [folder, [...scenariosArgs, '--child', ''], /^dwfb inspect: Name the child call with --child <index>\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', 'judged', '--child', '1.5'], /^dwfb inspect: The child call "1\.5" is not a whole number written in digits\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', 'judged', '--child=-1'], /^dwfb inspect: The child call "-1" is not a whole number written in digits\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', 'judged', '--call', '0', '--child', '0'], /^dwfb inspect: Name --call or --child, not both\.\n\nUsage: dwfb inspect/],
      [folder, [...scenariosArgs, '--scenario', 'judged', '--child', '0'], /^dwfb inspect: The simulation made no child call, and it ended as returned\.\n$/],
      [folder, ['inspect', 'children.js', '--scenarios', 'children.scenarios.js', '--child', '4'], /^dwfb inspect: The simulation made 4 child calls, so name a child call from 0 to 3\.\n$/],
      [folder, [...scenariosArgs, '--config', 'dwfb.config.js'], /^dwfb inspect: Name --scenarios or --config, not both, since a named scenarios file needs no config file\.\n\nUsage: dwfb inspect/],
      [folder, ['inspect', 'events.js'], /^dwfb inspect: No config file dwfb\.config\.js or dwfb\.config\.mjs exists here, so name the scenarios file with --scenarios <file>\.\n$/],
      [configFolder, ['inspect', 'b.js'], /^dwfb inspect: The config file dwfb\.config\.js has no workflow whose out is b\.js, so name the scenarios file with --scenarios <file>\.\n$/],
      [configFolder, ['inspect', 'a.js'], /^dwfb inspect: The workflow whose entry is a\.js has no scenarios, so name the scenarios file with --scenarios <file>\.\n$/],
      [folder, ['inspect', 'missing.js', '--scenarios', 'answer.scenarios.js'], /^dwfb inspect: The script file missing\.js does not exist\.\n$/],
      [configFolder, ['inspect', 'dist/a.js', '--config', 'missing-out.config.js'], /^dwfb inspect: The out file dist\/a\.js of the workflow whose entry is a\.js does not exist, so run dwfb build a\.js --config missing-out\.config\.js\.\n$/],
      [folder, scenariosArgs, /^dwfb inspect: The scenarios file events\.scenarios\.js holds 2 scenarios, so name one with --scenario <name>: "judged", "no draft"\.\n$/],
      [folder, ['inspect', 'events.js', '--scenarios', 'tab.scenarios.js'], /^dwfb inspect: The scenarios file tab\.scenarios\.js holds 2 scenarios, so name one with --scenario <name>: "a\\u\{0009\}b", "c"\.\n$/],
      [folder, [...scenariosArgs, '--scenario', 'other'], /^dwfb inspect: The scenarios file events\.scenarios\.js holds no scenario named "other"\.\n$/],
    ];

    for (const [cwd, args, message] of cases) {
      const { status, stdout, stderr } = runCommand(args, cwd);
      assert.deepEqual({ status, stdout }, { status: 2, stdout: '' }, args.join(' '));
      assert.match(stderr, message, args.join(' '));
    }
  });

  it('prints what each example of docs/inspect.md shows, for the example files of docs/simulate.md', async () => {
    const exampleFiles = [...(await readFile(SIMULATE_DOC, 'utf8')).matchAll(DOC_FILE_PATTERN)].map((match) => match.groups);
    const runs = [...(await readFile(INSPECT_DOC, 'utf8')).matchAll(DOC_RUN_PATTERN)].map((match) => match.groups);
    const folder = await makeTemporaryFolder();

    assert.equal(runs.length, 4, 'docs/inspect.md shows an example of the events and one of a call, for a script with calls and for one with a child call');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    for (const { path, code } of exampleFiles) {
      await mkdir(join(folder, dirname(path)), { recursive: true });
      await writeFile(join(folder, path), code);
    }
    for (const { args, output } of runs) {
      const commandArgs = [...args.matchAll(ARGUMENT_PATTERN)].map(({ groups }) => groups.quoted ?? groups.bare);
      assert.deepEqual(runCommand(commandArgs, folder), { status: 0, stdout: output, stderr: '' }, args);
    }
  });

  it('prints its usage for inspect --help, and the main usage lists it', () => {
    const { status, stdout } = runCommand(['inspect', '--help']);

    assert.equal(status, 0);
    assert.match(stdout, /^Usage: dwfb inspect <script> \[--scenarios <file>\] \[--scenario <name>\] \[--call <index>\] \[--child <index>\] \[options\]\n[^]*\n {2}--call <index> {7}Print the call of this index in full\. The first call is 0\.\n {2}--child <index> {6}Print the child call of this index in full\. The first child call is 0\.\n/);
    assert.match(runCommand(['--help']).stdout, /\n {2}inspect <script> \[--scenarios <file>\] \[--scenario <name>\] \[--call <index>\] \[--child <index>\]\n {35}Run a workflow script against one scenario/);
  });
});
