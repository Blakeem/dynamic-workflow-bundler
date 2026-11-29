import { formatSimulationEnd } from './format-simulation-end.js';
import { UsageError } from './usage-error.js';

/** @typedef {import('./simulate.js').Trace} Trace */
/** @typedef {import('./simulate.js').TraceCall} TraceCall */
/** @typedef {import('./simulate.js').TraceChildCall} TraceChildCall */
/** @typedef {import('./simulate.js').ScriptedReturn} ScriptedReturn */
/** @typedef {'string' | 'object' | 'array' | 'number' | 'boolean' | 'null' | 'undefined'} ChildReturnedType */

/**
 * @typedef {object} InspectionGroup The group a call runs in.
 * @property {number} index The index of the group in the trace's `groups`.
 * @property {'parallel' | 'pipeline'} kind
 * @property {number} item The call's thunk or item, from 0.
 * @property {number} items The count of thunks or items of the group.
 * @property {number} stage The call's stage, from 0. A parallel() thunk runs in stage 0.
 * @property {number} stages 1 for parallel().
 */

/**
 * @typedef {{ kind: 'phase', title: string }
 *   | { kind: 'log', text: string }
 *   | { kind: 'call', index: number, label: string | null, phase: string | null, group: InspectionGroup | null,
 *       promptLength: number, returnedType: 'string' | 'object' | 'null' | 'none', returnedLength: number | null }
 *   | { kind: 'child', index: number, name: string | null, scriptPath: string | null,
 *       outcomeType: 'returned' | 'threw' | 'none', returnedType: ChildReturnedType | null, returnedLength: number | null,
 *       thrown: { name: string, message: string } | null }
 * } InspectionEvent One event of the trace. A call's `returnedType` is 'none' for each call of the trace with no
 *   `returned` key. A child call's `outcomeType` is 'none' for each child call of the trace with no `outcome`
 *   key, its `returnedType` is null for every `outcomeType` but 'returned', and its `thrown` is null for every
 *   `outcomeType` but 'threw'. `returnedLength` is the length of a string return and null for every other
 *   `returnedType`.
 *   `promptLength` and `returnedLength` count UTF-16 code units, as `String.prototype.length` does.
 */

/**
 * @typedef {object} InspectionCall One call in full.
 * @property {number} index
 * @property {string | null} label
 * @property {string | null} phase
 * @property {InspectionGroup | null} group
 * @property {unknown} opts
 * @property {string} prompt
 * @property {ScriptedReturn} [returned] Absent when the call of the trace has no `returned` key.
 */

/**
 * @typedef {TraceChildCall} InspectionChildCall One child call in full, as the trace records it.
 */

/**
 * @typedef {object} Inspection What `dwfb inspect` shows of one trace, made of JSON values only.
 * @property {string} script
 * @property {string | null} scenario
 * @property {string} runtime
 * @property {import('./simulate.js').TraceEnd} end
 * @property {number} callCount The length of the trace's `calls`.
 * @property {InspectionEvent[]} [events] The events in the order the script made them, absent when `call` or
 *   `childCall` is present.
 * @property {InspectionCall} [call] The call named, absent with no call and for a refused trace.
 * @property {InspectionChildCall} [childCall] The child call named, absent with no child call and for a refused
 *   trace.
 */

/**
 * Shapes a trace into an inspection: its events in order with each call and child call summarized, or one call
 * or one child call in full. A refused trace gives its findings in `end` and no call, whatever `call` and
 * `child` name.
 * For a trace that was not refused, throws a UsageError for both a call and a child, for a call that is not the
 * index of a call of the trace, and for a child that is not the index of a child call of the trace.
 * @param {Trace} trace
 * @param {unknown} [call] The index of the call to give in full, or undefined.
 * @param {unknown} [child] The index of the child call to give in full, or undefined. With no call and no
 *   child, the inspection gives the events.
 * @returns {Inspection}
 */
export function createInspection(trace, call, child) {
  const head = { script: trace.script, scenario: trace.scenario, runtime: trace.runtime, end: trace.end, callCount: trace.calls.length };

  if ((call === undefined && child === undefined) || trace.end.kind === 'refused') return { ...head, events: trace.events.map((event) => convertEvent(trace, event)) };
  if (call !== undefined && child !== undefined) throw new UsageError('Name a call or a child call, not both');
  if (child !== undefined) {
    checkIndex(child, trace.childCalls.length, 'child call', trace);
    return { ...head, childCall: trace.childCalls[/** @type {number} */ (child)] };
  }
  checkIndex(call, trace.calls.length, 'call', trace);
  return { ...head, call: convertCall(trace, trace.calls[/** @type {number} */ (call)]) };
}

/**
 * @param {unknown} index
 * @returns {index is number} True for a whole number of 0 or more, which the index of a call or of a child call
 *   of some trace can be.
 */
export function isIndexShape(index) {
  return Number.isInteger(index) && /** @type {number} */ (index) >= 0;
}

/**
 * @param {unknown} index
 * @param {number} count The count of calls or of child calls of the trace.
 * @param {'call' | 'child call'} noun What the index names, which takes an s for any other count than 1.
 * @param {Trace} trace A trace that was not refused.
 */
function checkIndex(index, count, noun, trace) {
  if (isIndexShape(index) && index < count) return;
  if (count === 0) throw new UsageError(`The simulation made no ${noun}, and it ended as ${formatSimulationEnd(trace)}`);
  if (count === 1) throw new UsageError(`The simulation made 1 ${noun}, so the one ${noun} is 0`);
  throw new UsageError(`The simulation made ${count} ${noun}s, so name a ${noun} from 0 to ${count - 1}`);
}

/**
 * @param {Trace} trace
 * @param {import('./simulate.js').TraceEvent} event
 * @returns {InspectionEvent}
 */
function convertEvent(trace, event) {
  if (event.kind === 'phase') return { kind: 'phase', title: trace.phases[event.index].title };
  if (event.kind === 'log') return { kind: 'log', text: trace.logs[event.index] };
  if (event.kind === 'child') return convertChildEvent(trace.childCalls[event.index]);
  const call = trace.calls[event.index];
  const returnedType = findReturnedType(call);

  return {
    kind: 'call',
    index: call.index,
    label: call.label,
    phase: call.phase,
    group: convertGroup(trace, call),
    promptLength: call.prompt.length,
    returnedType,
    returnedLength: returnedType === 'string' ? /** @type {string} */ (call.returned).length : null,
  };
}

/**
 * @param {Trace} trace
 * @param {TraceCall} call
 * @returns {InspectionCall}
 */
function convertCall(trace, call) {
  const { index, label, phase, opts, prompt } = call;
  const inspectionCall = { index, label, phase, group: convertGroup(trace, call), opts, prompt };

  return Object.hasOwn(call, 'returned') ? { ...inspectionCall, returned: call.returned } : inspectionCall;
}

/**
 * @param {Trace} trace
 * @param {TraceCall} call
 * @returns {InspectionGroup | null}
 */
function convertGroup(trace, call) {
  if (call.group === null) return null;
  const { kind, items, stages } = trace.groups[call.group.group];

  return { index: call.group.group, kind, item: call.group.item, items, stage: call.group.stage, stages };
}

/**
 * @param {TraceCall} call
 * @returns {'string' | 'object' | 'null' | 'none'} 'none' for a call with no `returned` key.
 */
function findReturnedType(call) {
  if (!Object.hasOwn(call, 'returned')) return 'none';
  if (call.returned === null) return 'null';
  return typeof call.returned === 'string' ? 'string' : 'object';
}

/**
 * @param {TraceChildCall} childCall
 * @returns {Extract<InspectionEvent, { kind: 'child' }>}
 */
function convertChildEvent(childCall) {
  const { index, name, scriptPath, outcome } = childCall;
  const head = { kind: /** @type {const} */ ('child'), index, name, scriptPath };
  let returnedType = null;

  if (outcome === undefined) return { ...head, outcomeType: 'none', returnedType: null, returnedLength: null, thrown: null };
  if (outcome.kind === 'threw') return { ...head, outcomeType: 'threw', returnedType: null, returnedLength: null, thrown: { name: outcome.name, message: outcome.message } };
  returnedType = findChildReturnedType(outcome);
  return {
    ...head,
    outcomeType: 'returned',
    returnedType,
    returnedLength: returnedType === 'string' ? /** @type {string} */ (outcome.value).length : null,
    thrown: null,
  };
}

/**
 * @param {Extract<import('./run-simulation.js').ChildOutcome, { kind: 'returned' }>} outcome
 * @returns {ChildReturnedType} 'undefined' for an outcome with no `value` key.
 */
function findChildReturnedType(outcome) {
  if (!Object.hasOwn(outcome, 'value')) return 'undefined';
  if (outcome.value === null) return 'null';
  if (Array.isArray(outcome.value)) return 'array';
  return /** @type {ChildReturnedType} */ (typeof outcome.value);
}
