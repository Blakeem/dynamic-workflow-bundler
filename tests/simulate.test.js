import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { simulate, validate } from 'dynamic-workflow-bundler';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { FIXES } from '../src/finding.js';
import { NESTING_LIMIT } from '../src/nesting-limit.js';
import { READ_BYTE_LIMIT } from '../src/read-byte-limit.js';
import { formatRealDisplayPath } from '../src/real-path.js';
import { compileSimulationScript, listMissingGlobalNames } from '../src/run-simulation.js';
import { simulateWithCompile, simulateWithDeadCall } from '../src/simulate.js';
import { SCENARIOS } from './fixtures/simulate/scenarios.js';
import { findSimulateFixture } from './support/find-simulate-fixture.js';
import { nestValue, OUT_OF_STACK_DEPTH } from './support/nest-value.js';
import { writeSizedFile } from './support/write-sized-file.js';

const INVALID_SCHEMA_START = 'agent({schema}) received an invalid JSON Schema: ';
// On Node.js 24.22.1 findNonJsonValue gets through these args and JSON.stringify runs out of stack in them.
const ARGS_STRINGIFY_OUT_OF_STACK_DEPTH = 5000;
const schemaProbe = JSON.parse(await readFile(new URL('./fixtures/runtime/schema-probe.measured.json', import.meta.url), 'utf8'));
const CHILD_PROBE_FOLDER = new URL('./fixtures/runtime/child-probe/', import.meta.url);
const childProbes = JSON.parse(await readFile(new URL('child-probes.measured.json', CHILD_PROBE_FOLDER), 'utf8'));
const temporaryFolders = [];
after(async () => {
  for (const folder of temporaryFolders) await rm(folder, { recursive: true, force: true });
});

/**
 * @param {string} name
 * @param {string} body The script after its meta statement.
 * @returns {Promise<string>} The path of a new script in a new folder.
 */
async function writeScript(name, body) {
  const folder = await mkdtemp(join(tmpdir(), 'dwfb-simulate-'));
  const script = join(folder, name);

  temporaryFolders.push(folder);
  await writeFile(script, `export const meta = { name: 'p', description: 'd' }\n${body}`);
  return script;
}

/**
 * Simulates a script, and checks that JSON keeps the entire trace.
 * @param {string} script
 * @param {import('../src/simulate.js').Scenario} [scenario]
 * @returns {Promise<import('../src/simulate.js').Trace>}
 */
async function simulateScript(script, scenario = undefined) {
  const trace = await simulate(scenario === undefined ? { script } : { script, scenario });

  assert.deepEqual(JSON.parse(JSON.stringify(trace)), trace);
  return trace;
}

/**
 * Gives each child call of the child probes the outcome that its child script gave on the runtime.
 * @param {Omit<import('../src/simulate.js').TraceChildCall, 'outcome'>} childCall
 * @returns {unknown}
 */
function answerProbeChild(childCall) {
  const target = childCall.scriptPath ?? childCall.name;
  const { args } = childCall;
  const isObjectArgs = args !== null && typeof args === 'object';

  // The JSON copy of what c-return.js returns for its args, which reach it unfrozen.
  if (target.endsWith('/c-return.js')) {
    const echo = args === undefined ? {} : { echo: args };
    return { returns: { ...echo, typeofArgs: typeof args, argsFrozen: isObjectArgs ? false : null, argsProto: isObjectArgs ? !Array.isArray(args) : null, big: 5, nan: null, list: [1, null, 3], date: { inner: [true, null] } } };
  }
  if (target.endsWith('/c-throw.js')) return { throws: { name: 'TypeError', message: 'child boom' } };
  if (target.endsWith('/c2-throws.js') && args.kind === 'custom') return { throws: { name: 'ChildError', message: 'custom boom' } };
  return { returns: undefined };
}

/**
 * @param {string} name
 * @param {import('../src/simulate.js').Scenario} [scenario]
 */
function simulateFixture(name, scenario = undefined) {
  return simulateScript(findSimulateFixture(name), scenario);
}

describe('simulate options', () => {
  it('rejects options of another shape with a UsageError, as validate() does', async () => {
    const script = findSimulateFixture('budget-args');

    await assert.rejects(simulate(null), { name: 'UsageError', message: 'simulate() takes an options object' });
    await assert.rejects(simulate({ script, scenarios: [] }), { name: 'UsageError', message: 'simulate() takes no option scenarios' });
    await assert.rejects(simulate({}), { name: 'UsageError', message: 'simulate() needs script, the path of a workflow script' });
    await assert.rejects(simulate({ script: findSimulateFixture('missing') }), { name: 'UsageError', message: /does not exist/ });
    await assert.rejects(simulate({ script, scenario: [] }), { name: 'UsageError', message: /takes scenario, an object/ });
  });

  it('rejects a scenario with an unknown key or a value of another shape', async () => {
    const script = findSimulateFixture('budget-args');
    const rejectScenario = (scenario, message) => assert.rejects(simulate({ script, scenario }), { name: 'UsageError', message });

    await rejectScenario({ respnd: {} }, 'The scenario takes no key respnd');
    await rejectScenario({ name: 7 }, 'The scenario name must be a string');
    await rejectScenario({ args: { list: [() => 1] } }, 'The scenario args hold a function at list[0], which JSON cannot carry');
    await rejectScenario({ args: 1n }, 'The scenario args are a BigInt, which JSON cannot carry');
    await rejectScenario({ args: nestValue(OUT_OF_STACK_DEPTH) }, 'The scenario args nest deeper than the simulator can copy. Nest them less deep');
    await rejectScenario({ args: nestValue(ARGS_STRINGIFY_OUT_OF_STACK_DEPTH) }, 'The scenario args nest deeper than the simulator can copy. Nest them less deep');
    await rejectScenario({ respond: ['x'] }, 'The scenario respond must be an object keyed by label prefix, or a function');
    await rejectScenario({ respond: 'x' }, 'The scenario respond must be an object keyed by label prefix, or a function');
    await rejectScenario({ respond: new Map([['review', 'pass']]) }, 'The scenario respond must be an object keyed by label prefix, or a function');
    for (const children of [[{ returns: 1 }], 'docs', null, new Map([['docs', { returns: 1 }]])]) {
      await rejectScenario({ children }, 'The scenario children must be an object keyed by the end of a target, or a function');
    }
    await rejectScenario([], 'simulate() takes scenario, an object of name, args, respond, children and budget');
    await rejectScenario({ budget: 5 }, 'The scenario budget must be an object of total, spent and spentPerCall');
    await rejectScenario({ budget: { totl: 5 } }, 'The scenario budget takes no key totl');
    for (const total of ['5', Number.NaN, -1]) {
      await rejectScenario({ budget: { total } }, 'The scenario budget total must be null or a number of 0 or more');
    }
    for (const spent of ['5', Number.NaN, Number.POSITIVE_INFINITY, -1, null]) {
      await rejectScenario({ budget: { spent } }, 'The scenario budget spent must be a finite number of 0 or more');
    }
    for (const spentPerCall of ['5', -1, Number.NaN, Number.POSITIVE_INFINITY, null]) {
      await rejectScenario({ budget: { spentPerCall } }, 'The scenario budget spentPerCall must be a finite number of 0 or more');
    }
  });

  it("passes the scenario's args and budget to the script", async () => {
    const trace = await simulateFixture('budget-args', { args: { list: [1] }, budget: { total: 10, spent: 4 } });

    assert.deepEqual(trace.end, { kind: 'returned', value: { args: { list: [1] }, total: 10, spent: 4, remaining: 6 } });
    assert.deepEqual((await simulateFixture('budget-args')).end, { kind: 'returned', value: { total: null, spent: 0, remaining: null } });
    assert.deepEqual((await simulateFixture('budget-args', { budget: { total: 0, spent: 0 } })).end, { kind: 'returned', value: { total: 0, spent: 0, remaining: 0 } });
  });

  it('adds spentPerCall to spent for each call that got a scripted return, so a script can stop between steps', async () => {
    const respond = { '': (call) => `${call.label} done` };
    const stopsEarly = await simulateFixture('budget-steps', { respond, budget: { total: 100, spent: 0, spentPerCall: 40 } });
    const runsAll = await simulateFixture('budget-steps', { respond, budget: { total: 100, spent: 10 } });

    assert.deepEqual(stopsEarly.end, { kind: 'returned', value: { done: ['plan done', 'build done'], spent: 80 } });
    assert.equal(stopsEarly.calls.length, 2);
    assert.deepEqual(runsAll.end, { kind: 'returned', value: { done: ['plan done', 'build done', 'review done'], spent: 10 } });
  });
});

describe('the trace', () => {
  it('records three calls in a parallel with their group stamps, the group, the phase and the log', async () => {
    const script = findSimulateFixture('parallel-plans');
    const trace = await simulateScript(script, SCENARIOS.plansAnswered);
    const plans = ['plan for plan parser', 'plan for plan loader', 'plan for plan writer'];

    assert.deepEqual(trace, {
      script: await formatRealDisplayPath(script),
      scenario: 'every plan answered',
      runtime: CONTRACT_RUNTIME_VERSION,
      end: { kind: 'returned', value: plans },
      calls: [
        { index: 0, label: 'plan parser', prompt: 'Plan the parser', opts: { label: 'plan parser' }, group: { group: 0, item: 0, stage: 0 }, phase: 'Plan', returned: plans[0] },
        { index: 1, label: 'plan loader', prompt: 'Plan the loader', opts: { label: 'plan loader' }, group: { group: 0, item: 1, stage: 0 }, phase: 'Plan', returned: plans[1] },
        { index: 2, label: 'plan writer', prompt: 'Plan the writer', opts: { label: 'plan writer' }, group: { group: 0, item: 2, stage: 0 }, phase: 'Plan', returned: plans[2] },
      ],
      childCalls: [],
      groups: [{ kind: 'parallel', items: 3, stages: 1, parent: null, beforeCall: 0 }],
      phases: [{ title: 'Plan', beforeCall: 0 }],
      logs: ['plans: 3'],
      events: [{ kind: 'phase', index: 0 }, { kind: 'call', index: 0 }, { kind: 'call', index: 1 }, { kind: 'call', index: 2 }, { kind: 'log', index: 0 }],
    });
  });

  it('records the lane that invoked each group and the count of calls made before it, and stamps each call with its innermost group', async () => {
    const body = [
      "await parallel([() => agent('Top', { label: 'top' })])",
      "await pipeline(['p'], () => parallel([() => agent('Stage', { label: 'stage' })]))",
      'await parallel([',
      "  () => agent('Sibling', { label: 'sibling' }),",
      "  async () => { await agent('Before', { label: 'before' }); return parallel([() => agent('After', { label: 'after' })]) },",
      '])',
      "await parallel([() => new Promise((resolve) => setTimeout(() => resolve(parallel([() => agent('Timer', { label: 'timer' })])), 10))])",
      "await Promise.all([parallel([() => agent('Left', { label: 'left' })]), parallel([() => agent('Right', { label: 'right' })])])",
      "return 'done'",
    ].join('\n');
    const trace = await simulateScript(await writeScript('group-parents.js', body), { respond: { '': 'any' } });
    const parallelGroup = (items, parent, beforeCall) => ({ kind: 'parallel', items, stages: 1, parent, beforeCall });

    assert.deepEqual(trace.end, { kind: 'returned', value: 'done' });
    assert.deepEqual(trace.groups, [
      parallelGroup(1, null, 0),
      { kind: 'pipeline', items: 1, stages: 1, parent: null, beforeCall: 1 },
      parallelGroup(1, { group: 1, item: 0, stage: 0 }, 1),
      parallelGroup(2, null, 2),
      parallelGroup(1, { group: 3, item: 1, stage: 0 }, 4),
      parallelGroup(1, null, 5),
      parallelGroup(1, { group: 5, item: 0, stage: 0 }, 5),
      parallelGroup(1, null, 6),
      parallelGroup(1, null, 6),
    ]);
    assert.deepEqual(trace.calls.map((call) => [call.label, call.group]), [
      ['top', { group: 0, item: 0, stage: 0 }],
      ['stage', { group: 2, item: 0, stage: 0 }],
      ['sibling', { group: 3, item: 0, stage: 0 }],
      ['before', { group: 3, item: 1, stage: 0 }],
      ['after', { group: 4, item: 0, stage: 0 }],
      ['timer', { group: 6, item: 0, stage: 0 }],
      ['left', { group: 7, item: 0, stage: 0 }],
      ['right', { group: 8, item: 0, stage: 0 }],
    ]);
  });

  it("counts a group's beforeCall without a call rejected for options the simulation cannot read, as a phase's", async () => {
    const body = [
      "try { await agent('Bad', { get label() { throw new Error('no label') } }) } catch {}",
      "phase('After')",
      "await parallel([() => agent('Good', { label: 'good' })])",
      "return 'done'",
    ].join('\n');
    const trace = await simulateScript(await writeScript('rejected-before-group.js', body), { respond: { '': 'any' } });

    assert.deepEqual(trace.end, { kind: 'returned', value: 'done' });
    assert.deepEqual([trace.calls.map((call) => call.label), trace.phases, trace.groups], [
      ['good'],
      [{ title: 'After', beforeCall: 0 }],
      [{ kind: 'parallel', items: 1, stages: 1, parent: null, beforeCall: 0 }],
    ]);
  });

  it('answers a review loop from a list, fail then pass', async () => {
    const trace = await simulateFixture('review-loop', SCENARIOS.reviewFailThenPass);

    assert.deepEqual(trace.end, { kind: 'returned', value: { status: 'passed', round: 2 } });
    assert.deepEqual(trace.calls.map((call) => [call.label, call.prompt, call.returned]), [
      ['draft', 'Write the draft', 'the draft'],
      ['review', 'Review round 1: the draft', { verdict: 'fail' }],
      ['review', 'Review round 2: the draft', { verdict: 'pass' }],
    ]);
  });

  it('gives null to the script for an agent that died', async () => {
    const trace = await simulateFixture('review-loop', SCENARIOS.reviewerDied);

    assert.deepEqual(trace.end, { kind: 'returned', value: { status: 'reviewer died', round: 1 } });
    assert.equal(trace.calls[1].returned, null);
  });

  it('records the label only when it is a string, the prompt as a string, and a JSON copy of the options or null', async () => {
    const calls = [{ label: 'review', model: 'fast' }, null, { label: 5 }];
    const trace = await simulateFixture('call-each', { args: { calls }, respond: { '': 'any' } });

    assert.deepEqual(trace.calls.map((call) => [call.index, call.label, call.prompt, call.opts, call.group]), [
      [0, 'review', 'Prompt 0', { label: 'review', model: 'fast' }, null],
      [1, null, 'Prompt 1', null, null],
      [2, null, 'Prompt 2', { label: 5 }, null],
    ]);
    assert.equal(trace.scenario, null);
  });

  it('records null for options JSON cannot hold, drops their functions, and records a prompt that is not a string as a string', async () => {
    const trace = await simulateFixture('opts-kinds', { respond: { '': 'any' } });

    assert.deepEqual(trace.calls.map((call) => [call.label, call.prompt, call.opts]), [
      ['big', 'BigInt', null],
      ['cycle', 'Cycle', null],
      ['run', 'Function', { label: 'run' }],
      [null, '42', null],
    ]);
    assert.deepEqual(trace.end, { kind: 'returned', value: 'done' });
  });

  it("gives the script a copy of each scripted return made of its realm's objects, so a change reaches no other call", async () => {
    const trace = await simulateFixture('copy-return', SCENARIOS.recordShared);

    assert.deepEqual(trace.end, { kind: 'returned', value: { isScriptRealm: true, second: ['kept'] } });
    assert.deepEqual(trace.calls[0].returned, { items: ['kept'] });
    assert.deepEqual(SCENARIOS.recordShared.respond, { record: { items: ['kept'] } });
  });
});

describe('a stop', () => {
  it('stops at a call that no key answers, which a parallel does not turn into null', async () => {
    const trace = await simulateFixture('parallel-plans', SCENARIOS.writerUnanswered);

    assert.deepEqual(trace.end, {
      kind: 'stopped',
      reason: 'unanswered',
      message: "No key of respond matches call 2 (label \"plan writer\"). Add a key that the label starts with, or the key ''",
      call: 2,
    });
    assert.equal(trace.calls.length, 3);
    assert.ok(!Object.hasOwn(trace.calls[2], 'returned'));
    assert.deepEqual(trace.logs, []);
  });

  it('stops at a call past the end of its list', async () => {
    const trace = await simulateFixture('review-loop', SCENARIOS.reviewUsedUp);

    assert.equal(trace.end.reason, 'unanswered');
    assert.equal(trace.end.call, 2);
    assert.match(trace.end.message, /list of key "review" holds 1 scripted return, which earlier calls used up/);
  });

  it('stops at a call that gets a value of the wrong type', async () => {
    const trace = await simulateFixture('review-loop', SCENARIOS.reviewString);

    assert.deepEqual(trace.end, {
      kind: 'stopped',
      reason: 'wrong-type',
      message: 'Key "review" of respond gives call 1 (label "review") a string, and a call with a schema takes a plain object or null. Give it a plain object or null',
      call: 1,
    });
  });

  it('stops at a call whose scripted return holds a value JSON cannot carry', async () => {
    const trace = await simulateFixture('review-loop', SCENARIOS.reviewDate);

    assert.equal(trace.end.reason, 'not-json');
    assert.match(trace.end.message, /holds a Date at reviewedAt, which JSON cannot carry/);
  });

  it('is not an error that a try and catch around agent() catches', async () => {
    const trace = await simulateFixture('catch-agent', SCENARIOS.answerUnanswered);

    assert.equal(trace.end.kind, 'stopped');
    assert.equal(trace.end.reason, 'unanswered');
    assert.deepEqual(trace.logs, []);
  });

  it('rejects with a UsageError that names the call when a respond function throws', async () => {
    const script = findSimulateFixture('catch-agent');
    const scriptPath = await formatRealDisplayPath(script);
    const rejectRespond = (respond, message) => assert.rejects(simulate({ script, scenario: { respond } }), { name: 'UsageError', message });

    await assert.rejects(simulate({ script, scenario: SCENARIOS.respondThrows }), {
      name: 'UsageError',
      message: 'The scenario\'s respond threw at call 0 (label "answer"). No answer written',
    });
    await rejectRespond(() => { throw new Error(`${script} is unread.`); }, `The scenario's respond threw at call 0 (label "answer"). ${scriptPath} is unread`);
    await rejectRespond(() => { throw new Error(''); }, 'The scenario\'s respond threw at call 0 (label "answer"). Its code threw a value that has no text');
  });

  it('ignores a stop at a call made after the script settled, and records the call with or without a scripted return', async () => {
    const lateCall = { index: 0, label: 'late', prompt: 'Late', opts: { label: 'late' }, group: null, phase: null };
    const unanswered = await simulateFixture('late-call', SCENARIOS.answerUnanswered);
    const wrongType = await simulateFixture('late-call', { respond: { late: 5 } });
    const answered = await simulateFixture('late-call', { respond: { late: 'late return' } });

    assert.deepEqual([unanswered.end, unanswered.calls, unanswered.events], [{ kind: 'returned', value: 'done' }, [lateCall], [{ kind: 'call', index: 0 }]]);
    assert.deepEqual([wrongType.end, wrongType.calls], [{ kind: 'returned', value: 'done' }, [lateCall]]);
    assert.deepEqual(answered.calls, [{ ...lateCall, returned: 'late return' }]);
  });

  it('rejects with a UsageError that names the call when a respond function throws at a call made after the script settled', async () => {
    await assert.rejects(simulate({ script: findSimulateFixture('late-call'), scenario: SCENARIOS.respondThrows }), {
      name: 'UsageError',
      message: 'The scenario\'s respond threw at call 0 (label "late"). No answer written',
    });
  });

  it('gives each call made after the script settled its own index, and counts it among the earlier calls of a later call', async () => {
    const body = "Promise.resolve().then(() => { agent('A', { label: 'a' }); agent('B', { label: 'b' }); agent('C', { label: 'c' }) })\nreturn 'done'";
    const earlierCounts = [];
    const respond = { a: 1, b: (call, earlierCalls) => { earlierCounts.push(earlierCalls.length); return 'b return'; }, c: [5] };
    const trace = await simulateScript(await writeScript('late-calls.js', body), { respond });

    assert.deepEqual(trace.calls.map((call) => [call.index, call.label, call.returned ?? 'none']), [[0, 'a', 'none'], [1, 'b', 'b return'], [2, 'c', 'none']]);
    assert.deepEqual(earlierCounts, [1]);
  });

  const missingName = listMissingGlobalNames().includes('Temporal') ? null : `Node ${process.version} defines Temporal`;
  it('stops before the script runs when it reads a runtime name this Node lacks', { skip: missingName ?? false }, async () => {
    const trace = await simulateFixture('reads-temporal');

    assert.deepEqual(trace.end, {
      kind: 'stopped',
      reason: 'node-lacks-name',
      message: `The script reads Temporal, which the runtime defines and Node ${process.version} does not, so the simulation cannot run it. Run it on a Node that defines Temporal`,
    });
    assert.deepEqual([trace.calls, trace.events], [[], []]);
  });

  it('stops with no call when the script waits on a promise that nothing settles', async () => {
    const trace = await simulateScript(await writeScript('waits.js', "log('waiting')\nawait new Promise(() => {})\n"));

    assert.deepEqual(trace.end, {
      kind: 'stopped',
      reason: 'never-settles',
      message: 'The script waits on a promise that nothing settles. A run of this script would not end',
    });
    assert.deepEqual([trace.calls, trace.logs], [[], ['waiting']]);
  });

  // The loop of each test that uses it never ends without the cap, so the timeout fails the test rather than hang the suite.
  const CALL_LIMIT_TEST_TIMEOUT = 60_000;

  it('stops at the call after the 1000th, the cap the runtime puts on one workflow, and answers the 1000th', { timeout: CALL_LIMIT_TEST_TIMEOUT }, async () => {
    const findLoop = "const bugs = [];\nwhile (bugs.length < 10) {\n  const found = await agent('Find bugs', { label: 'find', schema: { type: 'object' } });\n  bugs.push(...found.bugs);\n}\nreturn bugs;\n";
    const capped = await simulateScript(await writeScript('find-loop.js', findLoop), { respond: { find: { bugs: [] } } });
    const counted = await simulateScript(await writeScript('count-calls.js', "for (let index = 0; index < args.count; index += 1) await agent('x');\nreturn args.count;\n"), { args: { count: 1000 }, respond: { '': 'any' } });

    assert.deepEqual(capped.end, {
      kind: 'stopped',
      reason: 'call-limit',
      message: 'The script made more than 1000 agent() calls, the cap the runtime puts on one workflow. Check the code that makes call 1000 (label "find")',
      call: 1000,
    });
    assert.equal(capped.calls.length, 1001);
    assert.deepEqual(capped.calls[999].returned, { bugs: [] });
    assert.ok(!Object.hasOwn(capped.calls[1000], 'returned'));
    assert.deepEqual([counted.end, counted.calls.length], [{ kind: 'returned', value: 1000 }, 1000]);
  });

  it('answers no call made after the script settled past the cap', { timeout: CALL_LIMIT_TEST_TIMEOUT }, async () => {
    const body = "for (let index = 0; index < 1000; index += 1) await agent('x');\nPromise.resolve().then(() => { agent('late 1'); agent('late 2') });\nreturn 'done';\n";
    const trace = await simulateScript(await writeScript('late-past-cap.js', body), { respond: { '': 'any' } });

    assert.deepEqual([trace.end, trace.calls.length], [{ kind: 'returned', value: 'done' }, 1002]);
    assert.deepEqual(trace.calls.slice(1000).map((call) => Object.hasOwn(call, 'returned')), [false, false]);
  });

  it('stops at the cap a loop that waits for a timer between calls it does not await', { timeout: CALL_LIMIT_TEST_TIMEOUT }, async () => {
    const timerLoop = "await agent('a');\nwhile (true) {\n  agent('x');\n  await new Promise((resolve) => setTimeout(resolve, 1));\n}\n";
    const trace = await simulateScript(await writeScript('timer-loop.js', timerLoop), { respond: { '': 'ok' } });

    assert.deepEqual([trace.end.reason, trace.end.call, trace.calls.length], ['call-limit', 1000, 1001]);
  });

  it('stops at a call whose respond function gives a promise, and lets no rejection of it reach the process', async () => {
    const script = await writeScript('answer.js', "return await agent('x')\n");
    const unhandled = [];
    const recordUnhandled = (reason) => unhandled.push(reason);
    let trace = null;

    process.on('unhandledRejection', recordUnhandled);
    try {
      trace = await simulateScript(script, { respond: async () => { throw new Error('boom'); } });
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', recordUnhandled);
    }
    assert.equal(trace.end.reason, 'wrong-type');
    assert.match(trace.end.message, /^The respond function gives call 0 \(no label\) a Promise/);
    assert.deepEqual(unhandled, []);
  });
});

describe('a refused script', () => {
  it('runs no code of a script that breaks the contract, and gives the findings validate() gives', async () => {
    const script = findSimulateFixture('no-meta');
    const trace = await simulateScript(script, SCENARIOS.answerUnanswered);

    assert.deepEqual(trace.end, { kind: 'refused', findings: (await validate({ script })).findings });
    assert.deepEqual([trace.calls, trace.groups, trace.phases, trace.logs, trace.events], [[], [], [], [], []]);
  });

  it('refuses a script whose agent() call holds a schema literal that the API refuses, also for a scenario that gives the call null', async () => {
    const script = await writeScript('workflow.js', "return await agent('p', { schema: { type: 'object', anyOf: [{ required: ['a'] }] } });\n");

    for (const scriptedReturn of [null, { a: 1 }]) {
      const trace = await simulateScript(script, { respond: { '': scriptedReturn } });

      assert.deepEqual(trace.end, { kind: 'refused', findings: (await validate({ script })).findings });
      assert.deepEqual(trace.end.findings.map(({ rule, line, column }) => ({ rule, line, column })), [{ rule: 'schema-api-refused', line: 2, column: 53 }]);
      assert.deepEqual(trace.calls, []);
    }
  });

  it('refuses a script larger than READ_BYTE_LIMIT as validate() refuses it', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'dwfb-simulate-'));
    const script = join(folder, 'workflow.js');
    temporaryFolders.push(folder);
    await writeSizedFile(script, READ_BYTE_LIMIT + 1);
    const trace = await simulateScript(script);

    assert.deepEqual(trace.end, { kind: 'refused', findings: (await validate({ script })).findings });
    assert.equal(trace.end.findings[0].rule, 'script-too-large');
  });

  it('refuses a script whose compile runs out of stack with source-too-deep at line 1, column 1, and passes any other compile error on', async () => {
    const script = await writeScript('compile-overflow.js', "log('ran');\nreturn 1;\n");
    const scriptPath = await formatRealDisplayPath(script);
    const overflowCompile = () => {
      throw new RangeError('Maximum call stack size exceeded');
    };
    const otherError = new RangeError('Invalid array length');
    const trace = await simulateWithCompile({ script, scenario: { name: 'deep' } }, overflowCompile);

    assert.deepEqual((await validate({ script })).findings, []);
    assert.deepEqual(trace, {
      script: scriptPath,
      scenario: 'deep',
      runtime: CONTRACT_RUNTIME_VERSION,
      end: { kind: 'refused', findings: [{ rule: 'source-too-deep', message: 'The script nests code deeper than dwfb can read', fix: FIXES['source-too-deep'], file: scriptPath, line: 1, column: 1 }] },
      calls: [],
      childCalls: [],
      groups: [],
      phases: [],
      logs: [],
      events: [],
    });
    await assert.rejects(simulateWithCompile({ script }, () => { throw otherError; }), (error) => error === otherError);
    assert.deepEqual((await simulateWithCompile({ script }, compileSimulationScript)).end, { kind: 'returned', value: 1 });
  });
});

describe('the schema of an agent() call', () => {
  it('throws as the runtime throws for a schema it refuses, and counts null and options that are not an object as no schema', async () => {
    const trace = await simulateFixture('schema-checks', SCENARIOS.schemaChecks);

    assert.deepEqual(trace.end.value, [
      'TelemetrySafeError: agent({schema}) received an invalid JSON Schema: data  | instanceof Error false',
      'TelemetrySafeError: agent({schema}) received an unusable JSON Schema — the | instanceof Error false',
      'TypeError: WeakMap keys must be objects or non-registered symbols | instanceof Error false',
      'TypeError: WeakMap keys must be objects or non-registered symbols | instanceof Error false',
      'ok string',
      'ok string',
      'ok object',
    ]);
    assert.deepEqual(trace.calls.map((call) => call.label), ['null', null, 'object']);
  });
});

describe(`schema-probe.measured.json, as Claude Code ${schemaProbe.measuredOn} ran it`, () => {
  for (const probe of schemaProbe.schemas) {
    it(`gives the measured outcome for the schema case ${probe.key}`, async () => {
      const isApiRefused = probe.outcome.agentFailed !== undefined;
      const literalSource = probe.schemaKind === 'function' ? "() => ({ type: 'object' })" : JSON.stringify(probe.schema);
      // dwfb validate refuses a script that writes such a schema as a literal, so the script reads it from args.
      const schemaSource = isApiRefused ? 'args.schema' : literalSource;
      const argsOption = isApiRefused ? { args: { schema: probe.schema } } : {};
      const script = await writeScript('workflow.js', `return await agent('p', { schema: ${schemaSource} });\n`);
      // Each required key gets a string, which passes every schema of these cases apart from a root const or enum.
      const requiredKeys = probe.schema?.required ?? [];
      const makeObjectReturn = () => probe.schema.const ?? probe.schema.enum?.[0] ?? { checked: true, ...Object.fromEntries(requiredKeys.map((key) => [key, 'x'])) };
      const scriptedReturn = probe.outcome.started === 'with the schema' ? makeObjectReturn() : 'checked';
      const trace = await simulateScript(script, { ...argsOption, respond: { '': scriptedReturn } });

      if (isApiRefused) {
        // On the runtime the API refused the request of the agent, so agent() gave the script null.
        assert.equal(trace.end.kind, 'stopped');
        assert.equal(trace.end.reason, 'api-refuses-schema');
        assert.equal(trace.end.call, 0);
        assert.deepEqual((await simulateScript(script, { ...argsOption, respond: { '': probe.outcome.returned } })).end, { kind: 'returned', value: null });
        return;
      }
      if (probe.outcome.threw === undefined) {
        assert.deepEqual(trace.end, { kind: 'returned', value: scriptedReturn });
        return;
      }
      assert.equal(trace.end.kind, 'threw');
      assert.equal(trace.end.name, probe.outcome.threw.name);
      if (probe.engineText) assert.ok(trace.end.message.startsWith(`${INVALID_SCHEMA_START}Invalid regular expression: `), trace.end.message);
      else assert.equal(trace.end.message, probe.outcome.threw.message);
      assert.deepEqual(trace.calls, []);
    });
  }

  const ANSWER_START = 'Output does not match required schema: ';

  for (const probe of schemaProbe.returns) {
    it(`gives the measured outcome for the return case ${probe.key}`, async () => {
      const script = await writeScript('workflow.js', `return await agent('p', { schema: ${JSON.stringify(probe.schema)} });\n`);
      const trace = await simulateScript(script, { respond: { '': probe.value } });

      if (probe.outcome === 'accepted') {
        assert.deepEqual(trace.end, { kind: 'returned', value: probe.returned });
        return;
      }
      assert.equal(trace.end.kind, 'stopped');
      assert.equal(trace.end.reason, 'breaks-schema');
      assert.equal(trace.end.call, 0);
      if (probe.answer !== null) assert.ok(trace.end.message.includes(` at ${probe.answer.slice(ANSWER_START.length)}. `), trace.end.message);
    });
  }
});

describe('a scripted return against the schema of its call', () => {
  it('stops at a call whose object breaks the schema, which the script cannot catch', async () => {
    const script = await writeScript('workflow.js', "try { return await agent('p', { label: 'review', schema: { type: 'object', properties: { pass: { type: 'boolean' } }, required: ['pass'] } }) } catch { return 'caught' }\n");
    const trace = await simulateScript(script, { respond: { review: { pass: 'yes' } } });

    assert.deepEqual(trace.end, {
      kind: 'stopped',
      reason: 'breaks-schema',
      message: 'Key "review" of respond gives call 0 (label "review") an object that breaks the schema of the call at /pass: must be boolean. Give it an object that passes the schema',
      call: 0,
    });
    assert.ok(!Object.hasOwn(trace.calls[0], 'returned'));
  });

  it('checks the return against the schema that agent() read once, for a getter that gives a fresh schema per read or throws after its first read', async () => {
    const freshBody = "const opts = { get schema() { return { type: 'object', required: ['a'] } } }\nreturn await agent('p', opts)\n";
    const onceBody = "let reads = 0\nconst opts = { get schema() { reads += 1; if (reads > 1) throw new Error('read twice'); return { type: 'object', required: ['a'] } } }\nreturn await agent('p', opts)\n";
    const stop = {
      kind: 'stopped',
      reason: 'breaks-schema',
      message: "Key \"\" of respond gives call 0 (no label) an object that breaks the schema of the call at root: must have required property 'a'. Give it an object that passes the schema",
      call: 0,
    };

    for (const body of [freshBody, onceBody]) {
      const trace = await simulateScript(await writeScript('workflow.js', body), { respond: { '': { b: 1 } } });

      assert.deepEqual(trace.end, stop);
      assert.equal(trace.calls.length, 1);
    }
  });

  it('stops at a call that gets an object when its schema holds anyOf, oneOf or allOf at its root, which the script cannot catch', async () => {
    // dwfb validate refuses a script that writes such a schema as a literal, so the script reads it from args.
    const script = await writeScript('workflow.js', "try { return await agent('p', { label: 'review', schema: args.schema }) } catch { return 'caught' }\n");
    const trace = await simulateScript(script, { args: { schema: { type: 'object', anyOf: [{ $ref: '#' }] } }, respond: { review: {} } });

    assert.deepEqual(trace.end, {
      kind: 'stopped',
      reason: 'api-refuses-schema',
      message: 'Key "review" of respond gives call 0 (label "review") an object, and the API refuses a schema that holds anyOf, oneOf or allOf at its root, so on the runtime the agent of the call fails and agent() returns null. Move the keyword under a property, or give the call null',
      call: 0,
    });
    assert.ok(!Object.hasOwn(trace.calls[0], 'returned'));
  });

  it('stops at a call whose check against the schema runs out of stack', async () => {
    const script = await writeScript('workflow.js', "return await agent('p', { schema: { type: 'object', properties: { a: { anyOf: [{ $ref: '#/properties/a' }] } } } })\n");
    const trace = await simulateScript(script, { respond: { '': { a: 1 } } });

    assert.deepEqual(trace.end, {
      kind: 'stopped',
      reason: 'check-out-of-stack',
      message: 'Key "" of respond gives call 0 (no label) an object, and the check of it against the schema runs out of stack, as for a schema whose $ref leads back to itself with no key between or an object nested too deep. Change the schema or nest the object less deep',
      call: 0,
    });
    assert.ok(!Object.hasOwn(trace.calls[0], 'returned'));
  });

  it('checks no return of a schema with no JSON copy, which agent() checks only for its root type', async () => {
    const body = "const schema = { type: 'object', required: ['a'] }\nschema.self = schema\nreturn await agent('p', { schema })\n";
    const trace = await simulateScript(await writeScript('workflow.js', body), { respond: { '': { b: 1 } } });

    assert.deepEqual(trace.end, { kind: 'returned', value: { b: 1 } });
  });

  it('checks no return of a schema with $async true and runs the scenarios after it', async () => {
    const script = await writeScript('workflow.js', "const r = await agent('p', { label: 'check', schema: { type: 'object', $async: true, required: ['a'] } })\nreturn r\n");
    const first = await simulateScript(script, { respond: { check: { b: 1 } } });
    const second = await simulateScript(script, { respond: { check: { a: 1 } } });

    assert.deepEqual(first.end, { kind: 'returned', value: { b: 1 } });
    assert.deepEqual(second.end, { kind: 'returned', value: { a: 1 } });
  });
});

describe('a child call', () => {
  const docsBody = [
    'let docs = null',
    'try {',
    "  docs = await workflow('gather-docs', { topic: args.topic })",
    '} catch (error) {',
    '  return { caught: `${error.name}: ${error.message}` }',
    '}',
    'return { count: docs.ok ? 1 : 0 }',
  ].join('\n');
  const gatherDocs = { index: 0, name: 'gather-docs', scriptPath: null, args: { topic: 'parsers' } };

  it('gives the script the value that children scripts for it, and records the child call', async () => {
    const script = await writeScript('gather-docs.js', docsBody);
    const trace = await simulateScript(script, { args: { topic: 'parsers' }, children: { 'gather-docs': { returns: { ok: true } } } });

    assert.deepEqual(trace.end, { kind: 'returned', value: { count: 1 } });
    assert.deepEqual(trace.childCalls, [{ ...gatherDocs, outcome: { kind: 'returned', value: { ok: true } } }]);
    assert.deepEqual([trace.calls, trace.events], [[], [{ kind: 'child', index: 0 }]]);
  });

  it('rejects the call with the error that children scripts, which a catch block reaches', async () => {
    const script = await writeScript('gather-docs-throws.js', docsBody);
    const trace = await simulateScript(script, { args: { topic: 'parsers' }, children: { 'gather-docs': { throws: { name: 'TypeError', message: 'no docs' } } } });

    assert.deepEqual(trace.end, { kind: 'returned', value: { caught: 'TypeError: no docs' } });
    assert.deepEqual(trace.childCalls, [{ ...gatherDocs, outcome: { kind: 'threw', name: 'TypeError', message: 'no docs' } }]);
  });

  it('records a child that returned undefined with no value, and ends with the name of a thrown child error the script throws again', async () => {
    const body = "const first = await workflow({ scriptPath: './first.js' })\nlog(typeof first)\nawait workflow('second')";
    const trace = await simulateScript(await writeScript('undefined-child.js', body), { children: { 'first.js': { returns: undefined }, second: { throws: { message: 'gone' } } } });

    assert.deepEqual(trace.childCalls, [
      { index: 0, name: null, scriptPath: './first.js', outcome: { kind: 'returned' } },
      { index: 1, name: 'second', scriptPath: null, outcome: { kind: 'threw', name: 'Error', message: 'gone' } },
    ]);
    assert.deepEqual([trace.logs, trace.end], [['undefined'], { kind: 'threw', name: 'Error', message: 'gone', frames: [] }]);
  });

  it('stops at a child call that gets no usable child outcome, which a catch block does not reach', async () => {
    const script = await writeScript('gather-docs-stops.js', docsBody);
    const unanswered = await simulateScript(script, { args: { topic: 'parsers' } });
    const wrongType = await simulateScript(script, { args: { topic: 'parsers' }, children: { docs: { ok: true } } });

    assert.deepEqual(unanswered.end, {
      kind: 'stopped',
      reason: 'child-unanswered',
      message: "No key of children matches child call 0 (name \"gather-docs\"). Add a key that the target ends with, or the key ''",
      childCall: 0,
    });
    assert.deepEqual(unanswered.childCalls, [gatherDocs]);
    assert.deepEqual([wrongType.end.kind, wrongType.end.reason, wrongType.childCalls], ['stopped', 'child-wrong-type', [gatherDocs]]);
  });

  it('records the args as the child gets them, a JSON copy, absent for none and null for args JSON cannot hold', async () => {
    const body = [
      "await workflow('none')",
      "await workflow('function', () => 1)",
      "await workflow('copied', { kept: 1, dropped() {}, map: new Map([[1, 2]]), list: [1, , NaN] })",
      "await workflow('big', { big: 1n })",
      "await workflow('symbol', Symbol('s'))",
    ].join('\n');
    const trace = await simulateScript(await writeScript('child-args.js', body), { children: { '': { returns: null } } });

    assert.deepEqual(trace.childCalls.map((childCall) => [childCall.name, Object.hasOwn(childCall, 'args') ? childCall.args : 'absent']), [
      ['none', 'absent'],
      ['function', 'absent'],
      ['copied', { kept: 1, map: {}, list: [1, null, null] }],
      ['big', null],
      ['symbol', null],
    ]);
  });

  it('rejects a call whose args hold a cycle with the TypeError of the runtime, and records no child call for it', async () => {
    const body = "const loop = {}\nloop.self = loop\ntry { await workflow('loop', loop) } catch (error) { return `${error.name}: ${error.message} ${error instanceof TypeError}` }";
    const trace = await simulateScript(await writeScript('child-cycle.js', body), { children: { '': { returns: 1 } } });

    assert.deepEqual([trace.end, trace.childCalls, trace.events], [{ kind: 'returned', value: 'TypeError: JSON.stringify cannot serialize cyclic structures. true' }, [], []]);
  });

  it('answers each call and child call after a value at the nesting limit, and stops at a value past it, which a try does not catch', async () => {
    const body = "for (const label of ['a', 'b']) {\n  try { await agent('Plan', { label, schema: { type: 'object' } }) } catch { return 'caught' }\n  try { await workflow(label) } catch { return 'caught' }\n}\nreturn 'done'";
    const script = await writeScript('nesting-limit.js', body);
    const atLimit = await simulate({ script, scenario: { respond: () => nestValue(NESTING_LIMIT), children: () => ({ returns: nestValue(NESTING_LIMIT) }) } });
    const pastLimitReturn = await simulate({ script, scenario: { respond: { '': nestValue(NESTING_LIMIT + 1) } } });
    const pastLimitOutcome = await simulate({ script, scenario: { respond: { '': {} }, children: { '': { returns: nestValue(NESTING_LIMIT + 1) } } } });

    assert.deepEqual([atLimit.end, atLimit.calls.length, atLimit.childCalls.length], [{ kind: 'returned', value: 'done' }, 2, 2]);
    assert.deepEqual([pastLimitReturn.end.reason, pastLimitReturn.end.call], ['not-json', 0]);
    assert.deepEqual([pastLimitOutcome.end.reason, pastLimitOutcome.end.childCall], ['child-not-json', 0]);
  });

  it('records the events of a script that logs, calls an agent and calls a child in the order it made them, and adds nothing to the budget', async () => {
    const body = "log('start')\nconst plan = await agent('Plan', { label: 'plan' })\nconst docs = await workflow('docs', plan)\nphase('Build')\nreturn { docs, spent: budget.spent() }";
    const scenario = { respond: { plan: 'the plan' }, children: { docs: (childCall) => ({ returns: `docs for ${childCall.args}` }) }, budget: { total: 100, spent: 0, spentPerCall: 10 } };
    const trace = await simulateScript(await writeScript('child-events.js', body), scenario);

    assert.deepEqual(trace.end, { kind: 'returned', value: { docs: 'docs for the plan', spent: 10 } });
    assert.deepEqual(trace.events, [{ kind: 'log', index: 0 }, { kind: 'call', index: 0 }, { kind: 'child', index: 0 }, { kind: 'phase', index: 0 }]);
    assert.deepEqual([trace.calls.length, trace.phases], [1, [{ title: 'Build', beforeCall: 1 }]]);
  });

  it('ignores a stop at a child call made after the script settled, and records it with no outcome', async () => {
    const body = "Promise.resolve().then(() => workflow('late'))\nreturn 'done'";
    const trace = await simulateScript(await writeScript('late-child.js', body));

    assert.deepEqual([trace.end, trace.childCalls, trace.events], [{ kind: 'returned', value: 'done' }, [{ index: 0, name: 'late', scriptPath: null }], [{ kind: 'child', index: 0 }]]);
  });

  it('rejects with a UsageError that names the child call when a children function throws', async () => {
    const script = await writeScript('child-function-throws.js', docsBody);

    await assert.rejects(simulate({ script, scenario: { args: { topic: 'parsers' }, children: () => { throw new Error('No outcome written.'); } } }), {
      name: 'UsageError',
      message: 'The scenario\'s children threw at child call 0 (name "gather-docs"). No outcome written',
    });
  });
});

describe(`child-probes.measured.json, as Claude Code ${childProbes.measuredOn} ran it`, () => {
  const probeArgs = { dir: '<dir>' };
  const scenario = { args: probeArgs, children: answerProbeChild };
  const runs = new Map();
  const simulateProbe = (probe) => {
    if (!runs.has(probe)) runs.set(probe, simulateScript(fileURLToPath(new URL(`${probe}.js`, CHILD_PROBE_FOLDER)), scenario));
    return runs.get(probe);
  };
  const cases = [
    ['workflow-probe', ['workflow return type', 'child throws error', 'parallel children', 'args circular', 'scriptPath number']],
    ['workflow-probe-2', ['child throws custom', 'order of a child start']],
  ];

  for (const [probe, keys] of cases) {
    for (const key of keys) {
      it(`gives the runtime's outcome for "${key}" of ${probe}.js`, async () => {
        const { end } = await simulateProbe(probe);

        assert.equal(end.kind, 'returned');
        assert.equal(end.value.facts[key], childProbes.probes[probe].facts[key]);
      });
    }
  }

  it('gives the first six answers of "return value realm" of workflow-probe.js, since a child value of another realm is no instance of the script\'s Object or Array', async () => {
    const { end } = await simulateProbe('workflow-probe');
    const answers = (text) => JSON.parse(text.slice('ok: '.length)).slice(0, 6);

    assert.deepEqual(answers(end.value.facts['return value realm']), answers(childProbes.probes['workflow-probe'].facts['return value realm']));
  });
});

describe('simulateWithDeadCall', () => {
  const body = "const first = await agent('A', { label: 'review' })\nconst second = await agent('B', { label: 'review' })\nconst third = await agent('C', { label: 'fix' })\nreturn { first, second, third }\n";

  it('gives the dead call null without asking respond, and counts it among the earlier calls and the uses of its key', async () => {
    const script = await writeScript('dead-call.js', body);
    const respond = { review: ['one', 'two'], fix: (call, earlierCalls) => JSON.stringify(earlierCalls.map(({ returned }) => returned)) };
    const throwing = { review: ['one', 'two'], fix: () => { throw new Error('asked'); } };
    const trace = await simulateWithDeadCall({ script, scenario: { respond } }, 0);

    assert.deepEqual(trace.end, { kind: 'returned', value: { first: null, second: 'two', third: '[null,"two"]' } });
    assert.deepEqual(trace.calls.map(({ index, returned }) => [index, returned]), [[0, null], [1, 'two'], [2, '[null,"two"]']]);
    assert.deepEqual((await simulateWithDeadCall({ script, scenario: { respond: throwing } }, 2)).end, { kind: 'returned', value: { first: 'one', second: 'two', third: null } });
  });

  it('gives the trace of simulate() for an index no call reaches, and the stops of simulate() for every other call', async () => {
    const script = await writeScript('dead-call-stops.js', body);
    const scenario = { respond: { review: ['one'], fix: 'fixed' } };
    const trace = await simulateWithDeadCall({ script, scenario }, 0);

    assert.deepEqual(await simulateWithDeadCall({ script, scenario: { respond: { review: ['one', 'two'], fix: 'fixed' } } }, 99), await simulate({ script, scenario: { respond: { review: ['one', 'two'], fix: 'fixed' } } }));
    assert.deepEqual(trace.end, { kind: 'stopped', reason: 'unanswered', message: 'The list of key "review" holds 1 scripted return, which earlier calls used up, so it has none for call 1 (label "review"). Add a scripted return to the list', call: 1 });
  });

  it('rejects options of another shape as simulate() does', async () => {
    await assert.rejects(simulateWithDeadCall(/** @type {any} */ (null), 0), { name: 'UsageError', message: 'simulate() takes an options object' });
    await assert.rejects(simulateWithDeadCall(/** @type {any} */ ({ script: 'a.js', scenarios: [] }), 0), { name: 'UsageError', message: 'simulate() takes no option scenarios' });
  });
});
