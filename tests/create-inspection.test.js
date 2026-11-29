import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createInspection, isIndexShape } from '../src/create-inspection.js';
import { UsageError } from '../src/usage-error.js';

const HEAD = { script: 'flow.js', scenario: 'stops at the last call', runtime: '2.1.332' };
const STOP_MESSAGE = 'No key of respond matches call 3 (no label)';
const PLAN_OPTS = { label: 'plan' };
const VERDICT = { verdict: 'pass' };
const PARALLEL_GROUP = { index: 0, kind: 'parallel', item: 1, items: 2, stage: 0, stages: 1 };
const PIPELINE_GROUP = { index: 1, kind: 'pipeline', item: 0, items: 1, stage: 1, stages: 2 };

/**
 * A trace whose call index differs from its group index at each call in a group, and whose last call is the
 * call the simulation stopped at.
 * @returns {import('../src/simulate.js').Trace}
 */
function createStoppedTrace() {
  return {
    ...HEAD,
    end: { kind: 'stopped', reason: 'unanswered', message: STOP_MESSAGE, call: 3 },
    calls: [
      { index: 0, label: 'plan', prompt: 'Plan it', opts: PLAN_OPTS, group: null, phase: 'Plan', returned: 'the plan' },
      { index: 1, label: 'fan a', prompt: 'Review part a', opts: { label: 'fan a' }, group: { group: 0, item: 0, stage: 0 }, phase: 'Fan', returned: VERDICT },
      { index: 2, label: 'fan b', prompt: 'Review part b', opts: { label: 'fan b' }, group: { group: 0, item: 1, stage: 0 }, phase: 'Fan', returned: null },
      { index: 3, label: null, prompt: 'Merge', opts: null, group: { group: 1, item: 0, stage: 1 }, phase: null },
    ],
    groups: [
      { kind: 'parallel', items: 2, stages: 1, parent: null, beforeCall: 1 },
      { kind: 'pipeline', items: 1, stages: 2, parent: null, beforeCall: 3 },
    ],
    phases: [
      { title: 'Plan', beforeCall: 0 },
      { title: 'Fan', beforeCall: 1 },
    ],
    logs: ['planned'],
    events: [
      { kind: 'phase', index: 0 },
      { kind: 'call', index: 0 },
      { kind: 'log', index: 0 },
      { kind: 'phase', index: 1 },
      { kind: 'call', index: 1 },
      { kind: 'call', index: 2 },
      { kind: 'call', index: 3 },
    ],
  };
}

/**
 * @param {number} callCount
 * @returns {import('../src/simulate.js').Trace} A trace that returned after `callCount` calls with no group
 *   and no phase.
 */
function createReturnedTrace(callCount) {
  const calls = Array.from({ length: callCount }, (_, index) => ({ index, label: null, prompt: 'p', opts: null, group: null, phase: null, returned: 'r' }));

  return { ...HEAD, end: { kind: 'returned', value: null }, calls, groups: [], phases: [], logs: [], events: calls.map((call) => ({ kind: 'call', index: call.index })) };
}

/**
 * @param {import('../src/simulate.js').Trace} trace
 * @param {unknown} call
 * @param {unknown} child
 * @returns {import('../src/create-inspection.js').Inspection} The inspection, after checking that JSON keeps it.
 */
function inspectTrace(trace, call = undefined, child = undefined) {
  const inspection = createInspection(trace, call, child);

  assert.deepEqual(JSON.parse(JSON.stringify(inspection)), inspection);
  return inspection;
}

describe('createInspection with no call', () => {
  it('gives the head of the trace, its call count and one event per event of the trace, in order', () => {
    const trace = createStoppedTrace();
    const inspection = inspectTrace(trace);

    assert.deepEqual(Object.keys(inspection), ['script', 'scenario', 'runtime', 'end', 'callCount', 'events']);
    assert.deepEqual(inspection, {
      ...HEAD,
      end: trace.end,
      callCount: 4,
      events: [
        { kind: 'phase', title: 'Plan' },
        { kind: 'call', index: 0, label: 'plan', phase: 'Plan', group: null, promptLength: 7, returnedType: 'string', returnedLength: 8 },
        { kind: 'log', text: 'planned' },
        { kind: 'phase', title: 'Fan' },
        { kind: 'call', index: 1, label: 'fan a', phase: 'Fan', group: { ...PARALLEL_GROUP, item: 0 }, promptLength: 13, returnedType: 'object', returnedLength: null },
        { kind: 'call', index: 2, label: 'fan b', phase: 'Fan', group: PARALLEL_GROUP, promptLength: 13, returnedType: 'null', returnedLength: null },
        { kind: 'call', index: 3, label: null, phase: null, group: PIPELINE_GROUP, promptLength: 5, returnedType: 'none', returnedLength: null },
      ],
    });
  });

  it('orders the keys of a call event and of its group as the inspection names them', () => {
    const callEvent = inspectTrace(createStoppedTrace()).events.at(-1);

    assert.deepEqual(Object.keys(callEvent), ['kind', 'index', 'label', 'phase', 'group', 'promptLength', 'returnedType', 'returnedLength']);
    assert.deepEqual(Object.keys(callEvent.group), ['index', 'kind', 'item', 'items', 'stage', 'stages']);
  });

  it('gives a refused trace no event and a call count of 0', () => {
    const end = { kind: 'refused', findings: [{ rule: 'meta-not-first', message: 'The first statement is not export const meta', fix: 'Make export const meta = { ... } the first statement', file: 'flow.js', line: 1, column: 1 }] };
    const trace = { ...HEAD, end, calls: [], groups: [], phases: [], logs: [], events: [] };

    assert.deepEqual(inspectTrace(trace), { ...HEAD, end, callCount: 0, events: [] });
  });
});

describe('createInspection with a call', () => {
  it('gives a call with a scripted return in full, with the group of its group index', () => {
    const trace = createStoppedTrace();
    const inspection = inspectTrace(trace, 2);

    assert.deepEqual(Object.keys(inspection), ['script', 'scenario', 'runtime', 'end', 'callCount', 'call']);
    assert.deepEqual(inspection, {
      ...HEAD,
      end: trace.end,
      callCount: 4,
      call: { index: 2, label: 'fan b', phase: 'Fan', group: PARALLEL_GROUP, opts: { label: 'fan b' }, prompt: 'Review part b', returned: null },
    });
    assert.deepEqual(Object.keys(inspection.call), ['index', 'label', 'phase', 'group', 'opts', 'prompt', 'returned']);
  });

  it('gives a call with no group and its string return', () => {
    assert.deepEqual(inspectTrace(createStoppedTrace(), 0).call, { index: 0, label: 'plan', phase: 'Plan', group: null, opts: PLAN_OPTS, prompt: 'Plan it', returned: 'the plan' });
  });

  it('gives the call the simulation stopped at with no returned key, in a later pipeline() stage', () => {
    const { call } = inspectTrace(createStoppedTrace(), 3);

    assert.deepEqual(call, { index: 3, label: null, phase: null, group: PIPELINE_GROUP, opts: null, prompt: 'Merge' });
    assert.equal(Object.hasOwn(call, 'returned'), false);
  });

  it('rejects a call that is not the index of a call, naming the calls the simulation made', () => {
    const severalCalls = 'The simulation made 4 calls, so name a call from 0 to 3';

    for (const call of [-1, 4, 1.5, '1', null, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => createInspection(createStoppedTrace(), call), (error) => error instanceof UsageError && error.message === severalCalls, String(call));
    }
    assert.throws(() => createInspection(createReturnedTrace(1), 1), { name: 'UsageError', message: 'The simulation made 1 call, so the one call is 0' });
    assert.throws(() => createInspection(createReturnedTrace(0), 0), { name: 'UsageError', message: 'The simulation made no call, and it ended as returned' });
  });

  it('rejects a call of a trace that threw before its first call, naming how it ended', () => {
    const trace = { ...createReturnedTrace(0), end: { kind: 'threw', name: 'TypeError', message: 'boom\tnow', frames: [] } };

    assert.throws(() => createInspection(trace, 0), { name: 'UsageError', message: 'The simulation made no call, and it ended as threw TypeError: boom\\u{0009}now' });
  });

  it('gives a refused trace its findings and no event for any call', () => {
    const end = { kind: 'refused', findings: [{ rule: 'meta-not-first', message: 'The first statement is not export const meta', fix: 'Make export const meta = { ... } the first statement', file: 'flow.js', line: 1, column: 1 }] };
    const trace = { ...HEAD, end, calls: [], groups: [], phases: [], logs: [], events: [] };

    for (const call of [0, 5, '1']) assert.deepEqual(inspectTrace(trace, call), { ...HEAD, end, callCount: 0, events: [] }, String(call));
  });

  it('gives the one call of a trace with one call', () => {
    assert.equal(inspectTrace(createReturnedTrace(1), 0).call.index, 0);
  });
});

describe('createInspection of child calls', () => {
  const OUTCOMES = [
    { kind: 'returned', value: 'abc' },
    { kind: 'returned', value: { ok: true } },
    { kind: 'returned', value: [1] },
    { kind: 'returned', value: 2 },
    { kind: 'returned', value: false },
    { kind: 'returned', value: null },
    { kind: 'returned' },
    { kind: 'threw', name: 'TypeError', message: 'no docs' },
  ];

  /**
   * @returns {import('../src/simulate.js').Trace} A returned trace with one child call per element of OUTCOMES,
   *   a last child call with no outcome, and one call between the first two child calls.
   */
  function createChildTrace() {
    const childCalls = [
      ...OUTCOMES.map((outcome, index) => ({ index, name: `child ${index}`, scriptPath: null, outcome })),
      { index: OUTCOMES.length, name: null, scriptPath: './late.js', args: { n: 1 } },
    ];
    const events = childCalls.map((childCall) => ({ kind: 'child', index: childCall.index }));

    return { ...createReturnedTrace(1), childCalls, events: [events[0], { kind: 'call', index: 0 }, ...events.slice(1)] };
  }

  it('gives one event per child call with its target and the type of its outcome, in the order of the events', () => {
    const { events } = inspectTrace(createChildTrace());
    const childEvent = (index, fields) => ({ kind: 'child', index, name: `child ${index}`, scriptPath: null, outcomeType: 'returned', returnedLength: null, thrown: null, ...fields });

    assert.deepEqual(events, [
      childEvent(0, { returnedType: 'string', returnedLength: 3 }),
      { kind: 'call', index: 0, label: null, phase: null, group: null, promptLength: 1, returnedType: 'string', returnedLength: 1 },
      childEvent(1, { returnedType: 'object' }),
      childEvent(2, { returnedType: 'array' }),
      childEvent(3, { returnedType: 'number' }),
      childEvent(4, { returnedType: 'boolean' }),
      childEvent(5, { returnedType: 'null' }),
      childEvent(6, { returnedType: 'undefined' }),
      childEvent(7, { outcomeType: 'threw', returnedType: null, thrown: { name: 'TypeError', message: 'no docs' } }),
      { kind: 'child', index: 8, name: null, scriptPath: './late.js', outcomeType: 'none', returnedType: null, returnedLength: null, thrown: null },
    ]);
    assert.deepEqual(Object.keys(events[0]), ['kind', 'index', 'name', 'scriptPath', 'outcomeType', 'returnedType', 'returnedLength', 'thrown']);
  });

  it('gives one child call in full as the trace records it', () => {
    const trace = createChildTrace();
    const inspection = inspectTrace(trace, undefined, 8);

    assert.deepEqual(Object.keys(inspection), ['script', 'scenario', 'runtime', 'end', 'callCount', 'childCall']);
    assert.deepEqual(inspection.childCall, { index: 8, name: null, scriptPath: './late.js', args: { n: 1 } });
    assert.deepEqual(inspectTrace(trace, undefined, 7).childCall, trace.childCalls[7]);
  });

  it('rejects a child that is not the index of a child call, naming the child calls the simulation made', () => {
    const severalChildCalls = 'The simulation made 9 child calls, so name a child call from 0 to 8';
    const oneChildCall = { ...createReturnedTrace(0), childCalls: [{ index: 0, name: 'a', scriptPath: null }], events: [{ kind: 'child', index: 0 }] };

    for (const child of [-1, 9, 1.5, '1', null, Number.NaN]) {
      assert.throws(() => createInspection(createChildTrace(), undefined, child), (error) => error instanceof UsageError && error.message === severalChildCalls, String(child));
    }
    assert.throws(() => createInspection(oneChildCall, undefined, 1), { name: 'UsageError', message: 'The simulation made 1 child call, so the one child call is 0' });
    assert.throws(() => createInspection({ ...createReturnedTrace(1), childCalls: [] }, undefined, 0), { name: 'UsageError', message: 'The simulation made no child call, and it ended as returned' });
  });

  it('rejects both a call and a child, and gives a refused trace its findings and no event for any child', () => {
    const end = { kind: 'refused', findings: [] };
    const refused = { ...HEAD, end, calls: [], childCalls: [], groups: [], phases: [], logs: [], events: [] };

    assert.throws(() => createInspection(createChildTrace(), 0, 0), { name: 'UsageError', message: 'Name a call or a child call, not both' });
    assert.deepEqual(inspectTrace(refused, undefined, 3), { ...HEAD, end, callCount: 0, events: [] });
  });
});

describe('isIndexShape', () => {
  it('holds for a whole number of 0 or more and for no other value', () => {
    for (const index of [0, 1, 1000]) assert.equal(isIndexShape(index), true, String(index));
    for (const index of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1', null, undefined]) assert.equal(isIndexShape(index), false, String(index));
  });
});
