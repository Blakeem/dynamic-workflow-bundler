import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findDivergedEvent } from '../src/find-diverged-event.js';

/**
 * @param {[string | null, unknown][]} calls The label and the scripted return of each call.
 * @param {{ before: number, outcome?: unknown, name?: string }[]} [childCalls] Each child call, made before the call at
 *   `before`, with its outcome and its name, which defaults to `d`.
 * @returns {import('../src/simulate.js').Trace}
 */
function createTrace(calls, childCalls = []) {
  const events = [];

  for (const [index] of calls.entries()) {
    childCalls.forEach(({ before }, childIndex) => {
      if (before === index) events.push({ kind: 'child', index: childIndex });
    });
    events.push({ kind: 'call', index });
  }
  return /** @type {any} */ ({
    calls: calls.map(([label, returned], index) => ({ index, label, prompt: '', opts: null, group: null, phase: null, returned })),
    childCalls: childCalls.map(({ outcome, name = 'd' }, index) => (outcome === undefined ? { index, name, scriptPath: null } : { index, name, scriptPath: null, outcome })),
    events,
  });
}

describe('findDivergedEvent', () => {
  const own = createTrace([['review', { verdict: 'fail' }], ['fix', 'ok'], ['review', { verdict: 'pass' }]]);

  it('gives null when the sweep simulation makes each call before the dead call as the own simulation does, and the dead call with null', () => {
    assert.equal(findDivergedEvent(own, createTrace([['review', { verdict: 'fail' }], ['fix', null]]), 1), null);
    assert.equal(findDivergedEvent(own, createTrace([['review', null], ['done', 'ok']]), 0), null);
  });

  it('gives the own call that the sweep simulation makes with another label or another return, or does not make', () => {
    assert.deepEqual(findDivergedEvent(own, createTrace([['review', { verdict: 'pass' }]]), 1), { kind: 'call', call: own.calls[0] });
    assert.deepEqual(findDivergedEvent(own, createTrace([['review', { verdict: 'fail' }], ['check', null]]), 1), { kind: 'call', call: own.calls[1] });
    assert.deepEqual(findDivergedEvent(own, createTrace([['review', { verdict: 'fail' }], ['fix', 'ok']]), 1), { kind: 'call', call: own.calls[1] });
    assert.deepEqual(findDivergedEvent(own, createTrace([['review', { verdict: 'fail' }]]), 1), { kind: 'call', call: own.calls[1] });
  });

  it('tells a call with no label from a call with another label', () => {
    const unlabeled = createTrace([[null, 'ok']]);

    assert.equal(findDivergedEvent(unlabeled, createTrace([[null, null]]), 0), null);
    assert.deepEqual(findDivergedEvent(unlabeled, createTrace([['', null]]), 0), { kind: 'call', call: unlabeled.calls[0] });
  });

  it('gives the own child call before the dead call that the sweep simulation makes with another outcome or target, or does not make', () => {
    const returned = { kind: 'returned', value: 0 };
    const ownWithChild = createTrace([['review', 'ok']], [{ before: 0, outcome: returned }]);
    const diverged = { kind: 'child', childCall: ownWithChild.childCalls[0] };

    assert.equal(findDivergedEvent(ownWithChild, createTrace([['review', null]], [{ before: 0, outcome: returned }]), 0), null);
    assert.deepEqual(findDivergedEvent(ownWithChild, createTrace([['review', null]], [{ before: 0, outcome: { kind: 'returned', value: 1 } }]), 0), diverged);
    assert.deepEqual(findDivergedEvent(ownWithChild, createTrace([['review', null]], [{ before: 0, outcome: { kind: 'returned' } }]), 0), diverged);
    assert.deepEqual(findDivergedEvent(ownWithChild, createTrace([['review', null]], [{ before: 0, outcome: returned, name: 'e' }]), 0), diverged);
    assert.deepEqual(findDivergedEvent(ownWithChild, createTrace([['review', null]]), 0), diverged);
  });

  it('reads no child call after the dead call, and names the first event that diverged', () => {
    const ownWithLaterChild = createTrace([['review', 'ok'], ['fix', 'ok']], [{ before: 1, outcome: { kind: 'returned', value: 0 } }]);

    assert.equal(findDivergedEvent(ownWithLaterChild, createTrace([['review', null]]), 0), null);
    assert.deepEqual(findDivergedEvent(ownWithLaterChild, createTrace([['review', 'no']]), 1), { kind: 'call', call: ownWithLaterChild.calls[0] });
  });
});
