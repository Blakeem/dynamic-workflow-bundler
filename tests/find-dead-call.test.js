import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findDeadCall } from '../src/find-dead-call.js';

const ROLES = ['review', 'review-deep', 'fix'];
const RETURNED_DONE = { kind: 'returned', value: { status: 'done' } };

/**
 * @param {{ label: string | null, returned?: unknown }[]} calls Each call, with no `returned` key for a call that got none.
 * @param {unknown} [end]
 * @returns {{ trace: import('../src/simulate.js').Trace }}
 */
function createRun(calls, end = RETURNED_DONE) {
  const traceCalls = calls.map((call, index) => ({ index, prompt: '', opts: null, group: null, phase: null, ...call }));

  return { trace: /** @type {any} */ ({ end, calls: traceCalls, logs: [] }) };
}

/**
 * @param {string} role
 * @param {string[]} [endTexts]
 * @returns {import('../src/read-swept-roles.js').SweptRole}
 */
function createSweptRole(role, endTexts = []) {
  return { role, line: 1, column: 1, endTexts, logTexts: [] };
}

describe('findDeadCall', () => {
  it('gives the first call of the role, by the longest role its label starts with, in the first scenario that has one', () => {
    const runs = [createRun([{ label: 'fix', returned: 'ok' }]), createRun([{ label: 'review-deep:1', returned: 'ok' }, { label: 'review:1', returned: 'ok' }, { label: 'review:2', returned: 'ok' }])];

    assert.deepEqual(findDeadCall(createSweptRole('review'), ROLES, runs), { runIndex: 1, call: runs[1].trace.calls[1] });
    assert.deepEqual(findDeadCall(createSweptRole('review-deep'), ROLES, runs), { runIndex: 1, call: runs[1].trace.calls[0] });
  });

  it('skips a call whose scripted return is null and a call with no scripted return', () => {
    const runs = [createRun([{ label: 'review', returned: null }, { label: 'review' }, { label: 'review', returned: { verdict: 'pass' } }])];

    assert.deepEqual(findDeadCall(createSweptRole('review'), ROLES, runs), { runIndex: 0, call: runs[0].trace.calls[2] });
  });

  it('skips a scenario whose own simulation ends with an end text of the role', () => {
    const runs = [
      createRun([{ label: 'review', returned: 'ok' }], { kind: 'returned', value: { status: 'halted: no review' } }),
      createRun([{ label: 'review', returned: 'ok' }], { kind: 'threw', name: 'Error', message: 'review missing', frames: [] }),
      createRun([{ label: 'review', returned: 'ok' }]),
    ];

    assert.deepEqual(findDeadCall(createSweptRole('review', ['no review', 'Error: review']), ROLES, runs), { runIndex: 2, call: runs[2].trace.calls[0] });
    assert.deepEqual(findDeadCall(createSweptRole('review', ['halted']), ROLES, runs), { runIndex: 1, call: runs[1].trace.calls[0] });
  });

  it('gives null for a role with no such call', () => {
    const runs = [createRun([{ label: 'fix', returned: 'ok' }, { label: null, returned: 'ok' }])];

    assert.equal(findDeadCall(createSweptRole('review'), ROLES, runs), null);
    assert.equal(findDeadCall(createSweptRole('fix', ['done']), ROLES, runs), null);
  });
});
