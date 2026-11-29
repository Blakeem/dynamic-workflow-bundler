import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSweep } from '../src/build-sweep.js';
import { FIXES } from '../src/finding.js';

const FILE = 'scripts/s.js';
const RETURNED_DONE = { kind: 'returned', value: { status: 'done' } };
const UNMARKED_SENTENCE = 'No comment says how the script shows a dead agent of the role "review"';
const DEAD_TEXT = 'With call 0 (label "review:1") of the scenario "a" dead';

/**
 * @param {unknown} end
 * @param {string[]} [logs]
 * @param {unknown[]} [returns] The scripted return of each call, each of the role "review".
 * @returns {import('../src/simulate.js').Trace}
 */
function createTrace(end, logs = [], returns = ['ok']) {
  const calls = returns.map((returned, index) => ({ index, label: `review:${index + 1}`, prompt: '', opts: null, group: null, phase: null, returned }));

  return /** @type {any} */ ({ end, calls, childCalls: [], logs, events: calls.map(({ index }) => ({ kind: 'call', index })) });
}

/**
 * @param {unknown} end
 * @param {string[]} [logs]
 * @returns {import('../src/simulate.js').Trace} A sweep simulation whose one call is the dead call.
 */
function createSweepTrace(end, logs = []) {
  return createTrace(end, logs, [null]);
}

/**
 * @param {{ endTexts?: string[], logTexts?: string[] }} texts
 * @returns {import('../src/read-swept-roles.js').SweptRole}
 */
function createSweptRole({ endTexts = [], logTexts = [] }) {
  return { role: 'review', line: 4, column: 30, endTexts, logTexts };
}

/**
 * Sweeps one role whose dead call is the first call of the one scenario "a".
 * @param {{ endTexts?: string[], logTexts?: string[] }} texts
 * @param {import('../src/simulate.js').Trace} ownTrace
 * @param {import('../src/simulate.js').Trace | null} sweepTrace Null for a role with no dead call.
 * @returns {{ roles: import('../src/build-sweep.js').RoleSweep[], findings: import('../src/finding.js').Finding[] }}
 */
function sweepRole(texts, ownTrace, sweepTrace) {
  const sweeps = [sweepTrace === null ? null : { deadCall: { runIndex: 0, call: ownTrace.calls[0] }, trace: sweepTrace }];

  return buildSweep({ file: FILE, sweptRoles: [createSweptRole(texts)], problems: [], runs: [{ name: 'a', trace: ownTrace }], sweeps });
}

/**
 * @param {Parameters<typeof sweepRole>} sweepArgs
 * @returns {[string, string][]} The rule and the message of each finding.
 */
function readFindings(...sweepArgs) {
  return sweepRole(...sweepArgs).findings.map(({ rule, message }) => [rule, message]);
}

describe('buildSweep', () => {
  it('gives the role result and the finding with its fix and place, and marks a role shown when no text is missing', () => {
    const own = createTrace(RETURNED_DONE);
    const failing = sweepRole({ endTexts: ['halted'] }, own, createSweepTrace(RETURNED_DONE, ['review died']));
    const passing = sweepRole({ endTexts: ['halted'] }, own, createSweepTrace({ kind: 'returned', value: { status: 'halted' } }));

    assert.deepEqual(failing, {
      roles: [{ role: 'review', line: 4, column: 30, endTexts: ['halted'], logTexts: [], scenario: 'a', call: 0, label: 'review:1', end: { kind: 'returned', status: 'done' }, newLogs: ['review died'], shown: false }],
      findings: [{ rule: 'dead-agent-end-missing', message: `${DEAD_TEXT}, the simulation returns the status "done", which does not hold "halted" of a // @dead-agent-end comment of the role "review"`, fix: FIXES['dead-agent-end-missing'], file: FILE, line: 4, column: 30 }],
    });
    assert.deepEqual([passing.roles[0].shown, passing.findings], [true, []]);
  });

  it('gives a role with no dead call null results, dead-agent-unmarked with no dead call and both forms of dead-agent-untested', () => {
    const own = createTrace(RETURNED_DONE);
    const unmarked = sweepRole({}, own, null);
    const untested = 'No scenario gives a call of the role "review" a scripted return that is no null';

    assert.deepEqual(unmarked.roles[0], { ...createSweptRole({}), scenario: null, call: null, label: null, end: null, newLogs: null, shown: false });
    assert.deepEqual(unmarked.findings.map(({ rule, message }) => [rule, message]), [
      ['dead-agent-unmarked', UNMARKED_SENTENCE],
      ['dead-agent-untested', `${untested}, so the sweep makes no call of it dead`],
    ]);
    assert.deepEqual(readFindings({ logTexts: ['died'] }, own, null), [['dead-agent-untested', `${untested}, so the sweep makes no call of it dead`]]);
    assert.deepEqual(readFindings({ endTexts: ['halted'] }, own, null), [['dead-agent-untested', `${untested} in a simulation whose end holds no // @dead-agent-end text of the role, so the sweep makes no call of it dead`]]);
  });

  it('gives dead-agent-unmarked in each form of its outcome', () => {
    const own = createTrace(RETURNED_DONE, ['start']);
    const stopped = { kind: 'stopped', reason: 'unanswered', message: 'No key of respond matches call 1 (label "recover")', call: 1 };

    assert.deepEqual(readFindings({}, own, createSweepTrace(stopped)), [
      ['dead-agent-unmarked', `${UNMARKED_SENTENCE}. ${DEAD_TEXT}, the simulation stops`],
      ['dead-agent-stopped', `${DEAD_TEXT}, the sweep of the role "review" stops. No key of respond matches call 1 (label "recover")`],
    ]);
    assert.deepEqual(readFindings({}, own, createSweepTrace({ kind: 'returned', value: { status: 'done', count: 0 } }, ['start'])), [['dead-agent-unmarked', `${UNMARKED_SENTENCE}. ${DEAD_TEXT}, the simulation returns the status "done", as with no dead call, and logs no new line`]]);
    assert.deepEqual(readFindings({}, own, createSweepTrace({ kind: 'returned', value: null }, ['start', 'late'])), [['dead-agent-unmarked', `${UNMARKED_SENTENCE}. ${DEAD_TEXT}, the simulation returns no status and logs the new line "late"`]]);
    assert.deepEqual(readFindings({}, createTrace({ kind: 'threw', name: 'Error', message: 'x', frames: [] }), createSweepTrace({ kind: 'returned', value: { status: 'Error: x' } })), [['dead-agent-unmarked', `${UNMARKED_SENTENCE}. ${DEAD_TEXT}, the simulation returns the status "Error: x" and logs no new line`]]);
  });

  it('gives dead-agent-stopped and checks no text of a sweep simulation that stopped', () => {
    const stopped = { kind: 'stopped', reason: 'call-limit', message: 'The script made more than 1000 agent() calls', call: 1000 };
    const result = sweepRole({ endTexts: ['halted'], logTexts: ['died'] }, createTrace(RETURNED_DONE), createSweepTrace(stopped));

    assert.deepEqual(result.findings.map(({ rule }) => rule), ['dead-agent-stopped']);
    assert.deepEqual([result.roles[0].end, result.roles[0].shown], [{ kind: 'stopped', reason: 'call-limit', message: 'The script made more than 1000 agent() calls' }, false]);
  });

  it('gives dead-agent-diverged and checks no text of a sweep simulation that does not make the calls of the own simulation up to the dead call', () => {
    const own = createTrace(RETURNED_DONE);
    const diverged = (call) => `${DEAD_TEXT}, the sweep simulation of the role "review" does not make ${call} as the scenario's own simulation makes it, so the sweep tests no death of the role`;
    const madeNoCall = sweepRole({ endTexts: ['halted'], logTexts: ['died'] }, own, createTrace(RETURNED_DONE, [], []));

    assert.deepEqual(madeNoCall.findings, [{ rule: 'dead-agent-diverged', message: diverged('call 0 (label "review:1")'), fix: FIXES['dead-agent-diverged'], file: FILE, line: 4, column: 30 }]);
    assert.equal(madeNoCall.roles[0].shown, false);
    assert.deepEqual(readFindings({}, own, createTrace(RETURNED_DONE, [], ['ok'])), [['dead-agent-unmarked', UNMARKED_SENTENCE], ['dead-agent-diverged', diverged('call 0 (label "review:1")')]]);
  });

  it('gives dead-agent-diverged for a sweep simulation whose call before the dead call has another label or another return', () => {
    const own = createTrace(RETURNED_DONE, [], [{ verdict: 'fail' }, 'ok']);
    const sweepLater = (sweepTrace) => buildSweep({ file: FILE, sweptRoles: [createSweptRole({ endTexts: ['halted'] })], problems: [], runs: [{ name: 'a', trace: own }], sweeps: [{ deadCall: { runIndex: 0, call: own.calls[1] }, trace: sweepTrace }] });
    const repeating = sweepLater(createTrace({ kind: 'returned', value: { status: 'halted' } }, [], [{ verdict: 'fail' }, null]));
    const otherReturn = sweepLater(createTrace(RETURNED_DONE, [], [{ verdict: 'pass' }, null]));
    const otherLabel = createTrace(RETURNED_DONE, [], [{ verdict: 'fail' }, null]);

    otherLabel.calls[1] = { ...otherLabel.calls[1], label: 'fix:2' };
    assert.deepEqual(repeating.findings, []);
    assert.deepEqual(otherReturn.findings.map(({ rule, message }) => [rule, message]), [['dead-agent-diverged', 'With call 1 (label "review:2") of the scenario "a" dead, the sweep simulation of the role "review" does not make call 0 (label "review:1") as the scenario\'s own simulation makes it, so the sweep tests no death of the role']]);
    assert.match(sweepLater(otherLabel).findings[0].message, /does not make call 1 \(label "review:2"\) as/);
  });

  it('gives dead-agent-diverged for a sweep simulation whose child call before the dead call has another outcome', () => {
    const withChild = (value) => {
      const trace = createTrace(RETURNED_DONE);

      return { ...trace, childCalls: [{ index: 0, name: 'd', scriptPath: null, outcome: { kind: 'returned', value } }], events: [{ kind: 'child', index: 0 }, ...trace.events] };
    };
    const own = withChild(0);
    const sweepOf = (value) => ({ ...withChild(value), calls: createSweepTrace(RETURNED_DONE).calls });

    assert.deepEqual(readFindings({ endTexts: ['done'] }, own, sweepOf(0)), []);
    assert.deepEqual(readFindings({ endTexts: ['done'] }, own, sweepOf(1)), [['dead-agent-diverged', `${DEAD_TEXT}, the sweep simulation of the role "review" does not make child call 0 (name "d") as the scenario's own simulation makes it, so the sweep tests no death of the role`]]);
  });

  it('gives one dead-agent-end-missing per end text the end does not hold, compared as written, with each form of the end', () => {
    const own = createTrace(RETURNED_DONE);
    const threw = { kind: 'threw', name: 'TypeError', message: 'no review', frames: [] };

    assert.deepEqual(readFindings({ endTexts: ['Error: no', 'No review', 'halted'] }, own, createSweepTrace(threw)), [
      ['dead-agent-end-missing', `${DEAD_TEXT}, the simulation throws TypeError: no review, which does not hold "No review" of a // @dead-agent-end comment of the role "review"`],
      ['dead-agent-end-missing', `${DEAD_TEXT}, the simulation throws TypeError: no review, which does not hold "halted" of a // @dead-agent-end comment of the role "review"`],
    ]);
    assert.deepEqual(readFindings({ endTexts: ['halted'] }, own, createSweepTrace({ kind: 'returned', value: 'halted' })), [['dead-agent-end-missing', `${DEAD_TEXT}, the simulation returns no status, which does not hold "halted" of a // @dead-agent-end comment of the role "review"`]]);
    assert.deepEqual(sweepRole({ endTexts: ['TypeError', 'no review'] }, own, createSweepTrace(threw)).roles[0].end, { kind: 'threw', name: 'TypeError', message: 'no review' });
  });

  it('gives dead-agent-log-missing per log text that no new line holds, and names the first new line cut to 120 characters', () => {
    const own = createTrace(RETURNED_DONE, ['review died']);
    const longLine = `${'x'.repeat(119)}\u{1F600}tail`;

    assert.deepEqual(readFindings({ logTexts: ['review died'] }, own, createSweepTrace(RETURNED_DONE, ['review died'])), [['dead-agent-log-missing', `${DEAD_TEXT}, the simulation logs no new line, and no new line holds "review died" of a // @dead-agent-log comment of the role "review"`]]);
    assert.deepEqual(readFindings({ logTexts: ['died', 'gone'] }, own, createSweepTrace(RETURNED_DONE, ['review died', longLine, 'review died', 'other'])), [['dead-agent-log-missing', `${DEAD_TEXT}, the simulation logs the new line "${'x'.repeat(119)}\u{1F600}..." and 2 more, and no new line holds "gone" of a // @dead-agent-log comment of the role "review"`]]);
    assert.deepEqual(sweepRole({ logTexts: ['died'] }, own, createSweepTrace(RETURNED_DONE, ['review died', 'review died'])).roles[0], { ...createSweptRole({ logTexts: ['died'] }), scenario: 'a', call: 0, label: 'review:1', end: { kind: 'returned', status: 'done' }, newLogs: ['review died'], shown: true });
  });

  it('writes each hidden character of a message as its escape, and sorts the findings by line, column, rule and text', () => {
    const own = createTrace(RETURNED_DONE);
    const sweptRoles = [{ role: 'fix', line: 9, column: 1, endTexts: ['a‍b', 'c'], logTexts: ['d'] }, createSweptRole({})];
    const problems = [{ rule: 'dead-agent-no-text', message: 'The // @dead-agent-end comment gives no text', line: 4, column: 30 }, { rule: 'dead-agent-misplaced', message: 'The // @dead-agent-end comment is not alone on the line above a label', line: 4, column: 30 }];
    const sweeps = [{ deadCall: { runIndex: 0, call: own.calls[0] }, trace: createSweepTrace({ kind: 'returned', value: null }) }, null];
    const { findings } = buildSweep({ file: FILE, sweptRoles, problems, runs: [{ name: 'a', trace: own }], sweeps });

    assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [
      ['dead-agent-misplaced', 4],
      ['dead-agent-no-text', 4],
      ['dead-agent-unmarked', 4],
      ['dead-agent-untested', 4],
      ['dead-agent-end-missing', 9],
      ['dead-agent-end-missing', 9],
      ['dead-agent-log-missing', 9],
    ]);
    assert.match(findings[4].message, /"a\\u\{200D\}b" of a/);
    assert.match(findings[5].message, /"c" of a/);
  });
});
