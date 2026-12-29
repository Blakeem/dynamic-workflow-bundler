import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { simulate, sweep, validate } from 'dynamic-workflow-bundler';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { FIXES } from '../src/finding.js';
import { formatSimulationEnd } from '../src/format-simulation-end.js';
import { formatRealDisplayPath } from '../src/real-path.js';
import { placeOf } from './support/place-of.js';

const FIXTURE_FOLDER = fileURLToPath(new URL('./fixtures/sweep/', import.meta.url));
const ANSWER_ALL_SCENARIOS = "export default [{ name: 'a', respond: { '': 'ok' } }];\n";

const folder = await mkdtemp(join(tmpdir(), 'dwfb-sweep-'));
await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
after(async () => {
  await rm(folder, { recursive: true, force: true });
});

/**
 * @param {string} name
 * @param {string} body The script after its meta statement.
 * @param {string} scenariosText
 * @returns {Promise<{ script: string, scenarios: string }>} The paths of a new script and its scenarios file.
 */
async function writeFiles(name, body, scenariosText) {
  const script = join(folder, `${name}.js`);
  const scenarios = join(folder, `${name}.scenarios.js`);

  await writeFile(script, `export const meta = { name: '${name}', description: 'd' };\n${body}`);
  await writeFile(scenarios, scenariosText);
  return { script, scenarios };
}

/**
 * @param {string} name
 * @param {string} body
 * @param {string} [scenariosText]
 * @returns {Promise<[string, string][]>} The rule and the message of each finding of the sweep.
 */
async function sweepFindings(name, body, scenariosText = ANSWER_ALL_SCENARIOS) {
  const { findings } = await sweep(await writeFiles(name, body, scenariosText));

  return findings.map(({ rule, message }) => [rule, message]);
}

/**
 * @param {unknown} options
 * @param {string} message
 */
async function assertUsageError(options, message) {
  await assert.rejects(sweep(/** @type {any} */ (options)), (error) => error.name === 'UsageError' && error.message === message);
}

describe('sweep', () => {
  it('gives each role result and each finding of the fixture script', async () => {
    const script = join(FIXTURE_FOLDER, 'roles.js');
    const text = await readFile(script, 'utf8');
    const scriptPath = await formatRealDisplayPath(script);
    const finding = (rule, message, place) => ({ rule, message, fix: FIXES[rule], file: scriptPath, ...place });
    const dead = (call, label) => `With call ${call} (label "${label}") of the scenario "notify fails" dead`;
    const roleResult = (role, fragment, texts, deadCall) => ({ role, ...placeOf(text, fragment), endTexts: [], logTexts: [], ...texts, ...deadCall });
    const done = { kind: 'returned', status: 'done' };
    const stopMessage = "No key of respond matches call 6 (label \"recover\"). Add a key that the label starts with, or the key ''";

    assert.deepEqual(await sweep({ script, scenarios: join(FIXTURE_FOLDER, 'roles.scenarios.js') }), {
      ok: false,
      script: scriptPath,
      runtime: CONTRACT_RUNTIME_VERSION,
      scenarioCount: 1,
      roles: [
        roleResult('plan', "'plan' }", { endTexts: ['no plan'] }, { scenario: 'notify fails', call: 0, label: 'plan', end: { kind: 'threw', name: 'Error', message: 'no plan' }, newLogs: [], shown: true }),
        roleResult('review', "'review' }", { endTexts: ['halted'], logTexts: ['review died'] }, { scenario: 'notify fails', call: 1, label: 'review', end: done, newLogs: ['review died'], shown: false }),
        roleResult('fix', "'fix' }", {}, { scenario: 'notify fails', call: 2, label: 'fix', end: done, newLogs: [], shown: false }),
        roleResult('check', "'check' }", { logTexts: ['check died'] }, { scenario: 'notify fails', call: 3, label: 'check', end: done, newLogs: [], shown: false }),
        roleResult('notify', "'notify' }", {}, { scenario: null, call: null, label: null, end: null, newLogs: null, shown: false }),
        roleResult('draft', "'draft' }", { endTexts: ['recovered'] }, { scenario: 'notify fails', call: 5, label: 'draft', end: { kind: 'stopped', reason: 'unanswered', message: stopMessage }, newLogs: [], shown: false }),
        roleResult('ship', '`ship:', {}, { scenario: 'notify fails', call: 6, label: 'ship:fast', end: done, newLogs: [], shown: false }),
      ],
      findings: [
        finding('dead-agent-end-missing', `${dead(1, 'review')}, the simulation returns the status "done", which does not hold "halted" of a // @dead-agent-end comment of the role "review"`, placeOf(text, "'review' }")),
        finding('dead-agent-unmarked', `No comment says how the script shows a dead agent of the role "fix". ${dead(2, 'fix')}, the simulation returns the status "done", as with no dead call, and logs no new line`, placeOf(text, "'fix' }")),
        finding('dead-agent-log-missing', `${dead(3, 'check')}, the simulation logs no new line, and no new line holds "check died" of a // @dead-agent-log comment of the role "check"`, placeOf(text, "'check' }")),
        finding('dead-agent-unmarked', 'No comment says how the script shows a dead agent of the role "notify"', placeOf(text, "'notify' }")),
        finding('dead-agent-untested', 'No scenario gives a call of the role "notify" a scripted return that is no null, so the sweep makes no call of it dead', placeOf(text, "'notify' }")),
        finding('dead-agent-stopped', `${dead(5, 'draft')}, the sweep of the role "draft" stops. ${stopMessage}`, placeOf(text, "'draft' }")),
        finding('dead-agent-misplaced', 'The // @dead-agent-end comment is not alone on the line above a label', placeOf(text, '// @dead-agent-end fast')),
        finding('dead-agent-no-text', 'The // @dead-agent-end comment gives no text', placeOf(text, '// @dead-agent-end\n')),
        finding('dead-agent-unmarked', `No comment says how the script shows a dead agent of the role "ship". ${dead(6, 'ship:fast')}, the simulation returns the status "done", as with no dead call, and logs no new line`, placeOf(text, '`ship:')),
      ],
      unread: [],
    });
  });

  it('gives dead-agent-end-missing for a script that ignores the result of a call, and no finding once a check of null throws the text', async () => {
    const ignoring = "// @dead-agent-end no review\nawait agent('Review.', { label: 'review' });\nreturn { status: 'done' };\n";
    const checking = "// @dead-agent-end no review\nconst review = await agent('Review.', { label: 'review' });\nif (review === null) throw new Error('no review');\nreturn { status: 'done' };\n";
    const passing = await sweep(await writeFiles('checking', checking, ANSWER_ALL_SCENARIOS));

    assert.deepEqual(await sweepFindings('ignoring', ignoring), [['dead-agent-end-missing', 'With call 0 (label "review") of the scenario "a" dead, the simulation returns the status "done", which does not hold "no review" of a // @dead-agent-end comment of the role "review"']]);
    assert.deepEqual([passing.ok, passing.findings, passing.roles?.[0].shown], [true, [], true]);
  });

  it('needs both end texts of a role with two', async () => {
    const body = "// @dead-agent-end halted\n// @dead-agent-end review\nconst review = await agent('Review.', { label: 'review' });\nreturn { status: review === null ? 'halted' : 'done' };\n";

    assert.deepEqual(await sweepFindings('two-ends', body), [['dead-agent-end-missing', 'With call 0 (label "review") of the scenario "a" dead, the simulation returns the status "halted", which does not hold "review" of a // @dead-agent-end comment of the role "review"']]);
    assert.deepEqual(await sweepFindings('two-ends-held', body.replace("'halted' :", "'halted: no review' :")), []);
  });

  it('shows a role whose script logs the text for a dead agent and ends as its own simulation does, also for a line the own simulation logs once', async () => {
    const logging = "// @dead-agent-log review died\nconst review = await agent('Review.', { label: 'review' });\nif (review === null) log('review died');\nreturn { status: 'done' };\n";
    const repeating = "log('retry');\n// @dead-agent-log retry\nconst review = await agent('Review.', { label: 'review' });\nif (review === null) log('retry');\nreturn { status: 'done' };\n";
    const shown = await sweep(await writeFiles('logging', logging, ANSWER_ALL_SCENARIOS));
    const repeated = await sweep(await writeFiles('repeating', repeating, ANSWER_ALL_SCENARIOS));

    assert.deepEqual([shown.ok, shown.roles?.[0].newLogs, shown.roles?.[0].shown], [true, ['review died'], true]);
    assert.deepEqual([repeated.ok, repeated.roles?.[0].newLogs, repeated.roles?.[0].shown], [true, ['retry'], true]);
    assert.deepEqual(await sweepFindings('not-repeating', repeating.replace("if (review === null) log('retry');\n", '')), [['dead-agent-log-missing', 'With call 0 (label "review") of the scenario "a" dead, the simulation logs no new line, and no new line holds "retry" of a // @dead-agent-log comment of the role "review"']]);
  });

  it('picks as the dead call no call whose scripted return is null, no call with none and no call of a scenario whose own end holds an end text', async () => {
    const logging = [
      '// @dead-agent-log review died',
      "const review = await agent('Review.', { label: 'review' });",
      "if (review === null) log('review died');",
      "Promise.resolve().then(() => agent('Late.', { label: 'review' }));",
      "return { status: 'done' };",
      '',
    ].join('\n');
    const ending = "// @dead-agent-end halted\nconst review = await agent('Review.', { label: 'review' });\nreturn { status: review === 'halt' || review === null ? 'halted' : 'done' };\n";
    const logged = await sweep(await writeFiles('skips-null', logging, "export default [{ name: 'dead', respond: { review: [null] } }, { name: 'runs', respond: { review: ['ok'] } }];\n"));
    const ended = await sweep(await writeFiles('skips-end', ending, "export default [{ name: 'halts', respond: { review: 'halt' } }, { name: 'runs', respond: { review: 'ok' } }];\n"));

    assert.deepEqual([logged.ok, logged.roles?.[0].scenario, logged.roles?.[0].call], [true, 'runs', 0]);
    assert.deepEqual([ended.ok, ended.roles?.[0].scenario, ended.roles?.[0].call], [true, 'runs', 0]);
  });

  it('gives the call after the dead call the element of its list after the one the dead call had', async () => {
    const body = "await agent('Review.', { label: 'review' });\nconst next = await agent('Review again.', { label: 'review' });\nreturn { status: next };\n";
    const { roles } = await sweep(await writeFiles('list', body, "export default [{ name: 'a', respond: { review: ['first', 'second'] } }];\n"));

    assert.deepEqual([roles?.[0].call, roles?.[0].end], [0, { kind: 'returned', status: 'second' }]);
  });

  it('gives dead-agent-stopped for a sweep simulation that makes a call its scenario gives no return, and the end check once the scenario holds a key for it', async () => {
    const body = "// @dead-agent-end recovered\nconst draft = await agent('Draft.', { label: 'draft' });\n// @unreached only a dead drafter leads to it\nif (draft === null) await agent('Recover.', { label: 'recover' });\nreturn { status: 'done' };\n";
    const stopMessage = 'No key of respond matches call 1 (label "recover"). Add a key that the label starts with, or the key \'\'';

    assert.deepEqual(await sweepFindings('stops', body, "export default [{ name: 'a', respond: { draft: 'ok' } }];\n"), [['dead-agent-stopped', `With call 0 (label "draft") of the scenario "a" dead, the sweep of the role "draft" stops. ${stopMessage}`]]);
    assert.deepEqual(await sweepFindings('recovers', body, "export default [{ name: 'a', respond: { draft: 'ok', recover: 'ok' } }];\n"), [['dead-agent-end-missing', 'With call 0 (label "draft") of the scenario "a" dead, the simulation returns the status "done", which does not hold "recovered" of a // @dead-agent-end comment of the role "draft"']]);
  });

  it('gives dead-agent-diverged for a respond that counts across simulations, so the sweep simulation never makes the dead call', async () => {
    const body = [
      "let verdict = await agent('Review.', { label: 'review' });",
      "while (verdict === 'fail') {",
      '  // @dead-agent-end no fix',
      "  const fix = await agent('Fix.', { label: 'fix' });",
      "  if (fix === null) throw new Error('no fix');",
      "  verdict = await agent('Review.', { label: 'review' });",
      '}',
      "return { status: 'done' };",
      '',
    ].join('\n');
    const counting = "let count = 0;\nexport default [{ name: 'a', respond: { review: () => (count++ === 0 ? 'fail' : 'pass'), fix: 'ok' } }];\n";
    const fixed = "export default [{ name: 'a', respond: { review: ['fail', 'pass'], fix: 'ok' } }];\n";
    const diverged = await sweep(await writeFiles('counting', body, counting));
    const fixRole = diverged.roles?.find(({ role }) => role === 'fix');

    assert.deepEqual(diverged.findings.filter(({ rule }) => rule !== 'dead-agent-unmarked').map(({ rule, message }) => [rule, message]), [['dead-agent-diverged', 'With call 1 (label "fix") of the scenario "a" dead, the sweep simulation of the role "fix" does not make call 0 (label "review") as the scenario\'s own simulation makes it, so the sweep tests no death of the role']]);
    assert.deepEqual([fixRole?.call, fixRole?.shown], [1, false]);
    assert.deepEqual((await sweep(await writeFiles('listed', body, fixed))).roles?.find(({ role }) => role === 'fix')?.shown, true);
  });

  it('gives dead-agent-diverged for a children function that counts across simulations, and shows the death with a fixed child outcome', async () => {
    const body = [
      "const d = await workflow('d');",
      '// @dead-agent-end review died',
      "const r = await agent('Review.', { label: 'review' });",
      "if (r === null) return { status: d === 0 ? 'review died' : 'other' };",
      "return { status: 'done' };",
      '',
    ].join('\n');
    const counting = "let count = 0;\nexport default [{ name: 'a', respond: { review: 'ok' }, children: { d: () => ({ returns: count++ }) } }];\n";
    const fixed = "export default [{ name: 'a', respond: { review: 'ok' }, children: { d: { returns: 0 } } }];\n";
    const diverged = await sweep(await writeFiles('counting-child', body, counting));

    assert.deepEqual(diverged.findings.map(({ rule, message }) => [rule, message]), [['dead-agent-diverged', 'With call 0 (label "review") of the scenario "a" dead, the sweep simulation of the role "review" does not make child call 0 (name "d") as the scenario\'s own simulation makes it, so the sweep tests no death of the role']]);
    assert.deepEqual((await sweep(await writeFiles('fixed-child', body, fixed))).roles?.[0]?.shown, true);
  });

  it('gives dead-agent-misplaced for a comment with a blank line below it, and dead-agent-untested with an end text for a role whose only scenario ends with it', async () => {
    const blank = "// @dead-agent-end no review\n\nconst review = await agent('Review.', { label: 'review' });\nif (review === null) throw new Error('no review');\nreturn { status: 'done' };\n";
    const untested = "// @dead-agent-end done\nawait agent('Review.', { label: 'review' });\nreturn { status: 'done' };\n";

    assert.deepEqual((await sweepFindings('blank', blank)).map(([rule]) => rule), ['dead-agent-misplaced', 'dead-agent-unmarked']);
    assert.deepEqual(await sweepFindings('untested', untested), [['dead-agent-untested', 'No scenario gives a call of the role "review" a scripted return that is no null in a simulation whose end holds no // @dead-agent-end text of the role, so the sweep makes no call of it dead']]);
  });

  it('leaves out a role that a // @unreached comment marks, with no finding', async () => {
    const body = "// @unreached a manual run alone audits\nif (args === 'audit') await agent('Audit.', { label: 'audit' });\nreturn { status: 'done' };\n";
    const result = await sweep(await writeFiles('unreached', body, "export default [{ name: 'a' }];\n"));

    assert.deepEqual([result.ok, result.roles, result.findings], [true, [], []]);
  });

  it('lists a scenario that stops as unread, with null roles, no finding of the sweep and ok false', async () => {
    const files = await writeFiles('stops-own', "await agent('Run.', { label: 'work' });\nreturn { status: 'done' };\n", "export default [{ name: 'a', respond: { '': 'ok' } }, { name: 'stops' }];\n");
    const stoppedTrace = await simulate({ script: files.script, scenario: { name: 'stops' } });

    assert.deepEqual(await sweep(files), {
      ok: false,
      script: await formatRealDisplayPath(files.script),
      runtime: CONTRACT_RUNTIME_VERSION,
      scenarioCount: 2,
      roles: null,
      findings: [],
      unread: [{ scenario: 'stops', reason: formatSimulationEnd(stoppedTrace) }],
    });
  });

  it('gives the contract findings of a refused script, and each of its scenarios as unread', async () => {
    const files = await writeFiles('refused', 'if (\n', "export default [{ name: 'a' }, { name: 'b' }];\n");
    const { findings } = await validate({ script: files.script });
    const result = await sweep(files);

    assert.notEqual(findings.length, 0);
    assert.deepEqual([result.ok, result.roles, result.findings, result.unread], [false, null, findings, [{ scenario: 'a', reason: 'refused' }, { scenario: 'b', reason: 'refused' }]]);
  });

  it('sweeps the text it read first when the script is saved broken during the own simulations', async () => {
    const scenariosText = "import { writeFileSync } from 'node:fs';\nconst breakScript = () => { writeFileSync(new URL('./refused-later.js', import.meta.url), 'if (\\n'); return 'ok'; };\nexport default [{ name: 'a', respond: { work: breakScript } }];\n";
    const files = await writeFiles('refused-later', "// @dead-agent-end the worker died\nconst answer = await agent('Run.', { label: 'work' });\nreturn { status: answer === null ? 'the worker died' : 'done' };\n", scenariosText);
    const result = await sweep(files);
    const saved = await validate({ script: files.script });

    assert.equal(saved.ok, false);
    assert.deepEqual([result.ok, result.findings, result.unread], [true, [], []]);
    assert.deepEqual(result.roles?.map(({ role, scenario, call }) => [role, scenario, call]), [['work', 'a', 0]]);
  });

  it('gives the findings of a sweep simulation whose compile runs out of stack, and its scenario as unread', async (context) => {
    const files = await writeFiles('overflow-later', "// @dead-agent-end the worker died\nconst answer = await agent('Run.', { label: 'work' });\nreturn { status: answer === null ? 'the worker died' : 'done' };\n", ANSWER_ALL_SCENARIOS);
    const { script } = await validate({ script: files.script });
    const { Script } = vm;
    let compileCount = 0;

    // The named import in run-simulation.js reads the builtin's export object only after a sync.
    context.mock.method(vm, 'Script', function compileOnce(text, options) {
      compileCount += 1;
      if (compileCount === 2) throw new RangeError('Maximum call stack size exceeded');
      return new Script(text, options);
    });
    syncBuiltinESMExports();

    try {
      assert.deepEqual(await sweep(files), {
        ok: false,
        script,
        runtime: CONTRACT_RUNTIME_VERSION,
        scenarioCount: 1,
        roles: null,
        findings: [{ rule: 'source-too-deep', message: 'The script nests code deeper than dwfb can read', fix: FIXES['source-too-deep'], file: script, line: 1, column: 1 }],
        unread: [{ scenario: 'a', reason: 'refused' }],
      });
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });

  it('runs each scenario once as its own simulation, and one sweep simulation per role with a dead call', async () => {
    const body = "await agent('Plan.', { label: 'plan' });\nawait agent('Work.', { label: 'work' });\nawait agent('Ship.', { label: 'ship' });\nreturn { status: 'done' };\n";
    const scenariosText = "globalThis.sweepAsked = [];\nconst respond = (call, earlierCalls) => { globalThis.sweepAsked.push([call.index, earlierCalls.map(({ returned }) => returned)]); return 'ok'; };\nexport default [{ name: 'a', respond: { plan: respond, work: respond, ship: null } }, { name: 'b', respond: { '': respond } }];\n";
    const result = await sweep(await writeFiles('counted', body, scenariosText));

    assert.deepEqual(result.roles?.map(({ role, scenario, call }) => [role, scenario, call]), [['plan', 'a', 0], ['work', 'a', 1], ['ship', 'b', 2]]);
    assert.deepEqual(/** @type {any} */ (globalThis).sweepAsked, [
      [0, []], [1, ['ok']],
      [0, []], [1, ['ok']], [2, ['ok', 'ok']],
      [1, [null]],
      [0, []],
      [0, []], [1, ['ok']],
    ]);
  });

  it('rejects options of another shape', async () => {
    const { scenarios } = await writeFiles('options', "return { status: 'done' };\n", "export default [{ name: 'a' }];\n");

    await assertUsageError(null, 'sweep() takes an options object');
    await assertUsageError({ script: 'a.js', scenarios, scenario: 'a' }, 'sweep() takes no option scenario');
    await assertUsageError(undefined, 'sweep() needs script, the path of a workflow script');
    await assertUsageError({ script: '', scenarios }, 'sweep() needs script, the path of a workflow script');
    await assertUsageError({ script: 'a.js' }, 'sweep() needs scenarios, the path of a scenarios file');
    await assertUsageError({ script: 'a.js', scenarios: 3 }, 'sweep() needs scenarios, the path of a scenarios file');
  });

  it('rejects for a scenarios file that does not load, and names the scenario and the dead call for a sweep simulation that cannot run', async () => {
    const body = "await agent('Review.', { label: 'review' });\nawait agent('Fix.');\nreturn { status: 'done' };\n";
    const scenariosText = "export default [{ name: 'a', respond: { review: 'ok', '': (call, earlierCalls) => { if (earlierCalls[0].returned === null) throw new Error('broken'); return 'ok'; } } }];\n";
    const files = await writeFiles('throwing', body, scenariosText);
    const message = `The simulation of ${files.script} with the scenario "a" of ${files.scenarios} and call 0 (label "review") dead cannot run. The scenario's respond threw at call 1 (no label). broken`;

    await assert.rejects(sweep({ script: files.script, scenarios: join(folder, 'missing.scenarios.js') }), { name: 'UsageError' });
    await assert.rejects(sweep(files), { name: 'UsageError', message });
  });
});
