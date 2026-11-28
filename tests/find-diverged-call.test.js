import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findDivergedCall } from '../src/find-diverged-call.js';

/**
 * @param {[string | null, unknown][]} calls The label and the scripted return of each call.
 * @returns {import('../src/simulate.js').TraceCall[]}
 */
function createCalls(calls) {
  return calls.map(([label, returned], index) => ({ index, label, prompt: '', opts: null, group: null, phase: null, returned }));
}

describe('findDivergedCall', () => {
  const own = createCalls([['review', { verdict: 'fail' }], ['fix', 'ok'], ['review', { verdict: 'pass' }]]);

  it('gives null when the sweep simulation makes each call before the dead call as the own simulation does, and the dead call with null', () => {
    assert.equal(findDivergedCall(own, createCalls([['review', { verdict: 'fail' }], ['fix', null]]), 1), null);
    assert.equal(findDivergedCall(own, createCalls([['review', null], ['done', 'ok']]), 0), null);
  });

  it('gives the own call that the sweep simulation makes with another label or another return, or does not make', () => {
    assert.equal(findDivergedCall(own, createCalls([['review', { verdict: 'pass' }]]), 1), own[0]);
    assert.equal(findDivergedCall(own, createCalls([['review', { verdict: 'fail' }], ['check', null]]), 1), own[1]);
    assert.equal(findDivergedCall(own, createCalls([['review', { verdict: 'fail' }], ['fix', 'ok']]), 1), own[1]);
    assert.equal(findDivergedCall(own, createCalls([['review', { verdict: 'fail' }]]), 1), own[1]);
  });

  it('tells a call with no label from a call with another label', () => {
    const unlabeled = createCalls([[null, 'ok']]);

    assert.equal(findDivergedCall(unlabeled, createCalls([[null, null]]), 0), null);
    assert.equal(findDivergedCall(unlabeled, createCalls([['', null]]), 0), unlabeled[0]);
  });
});
