import { isDeepStrictEqual } from 'node:util';

/** @typedef {import('./simulate.js').Trace} Trace */
/** @typedef {import('./simulate.js').TraceCall} TraceCall */
/** @typedef {import('./simulate.js').TraceChildCall} TraceChildCall */

/**
 * @typedef {{ kind: 'call', call: TraceCall } | { kind: 'child', childCall: TraceChildCall }} DivergedEvent
 *   The call or the child call of the scenario's own simulation.
 */

/**
 * Finds the first call or child call of a scenario's own simulation, up to its dead call, that the sweep simulation
 * does not make as the own simulation makes it. A respond or a children function that keeps state between
 * simulations, such as a count at the top level of the scenarios file, gives the second simulation other returns or
 * child outcomes, so its dead call may be another call or none.
 * @param {Trace} ownTrace The scenario's own simulation.
 * @param {Trace} sweepTrace Its sweep simulation.
 * @param {number} deadCallIndex The index of the dead call, a call of `ownTrace`.
 * @returns {DivergedEvent | null} Null when the sweep simulation makes each call before the dead call with the label
 *   and the return of the own simulation, each child call before it with the target and the child outcome of the own
 *   simulation, and the dead call with its label and null.
 */
export function findDivergedEvent(ownTrace, sweepTrace, deadCallIndex) {
  for (const { kind, index } of ownTrace.events) {
    if (kind === 'child' && !isSameChildCall(ownTrace.childCalls[index], sweepTrace.childCalls[index])) return { kind: 'child', childCall: ownTrace.childCalls[index] };
    if (kind !== 'call') continue;

    const ownCall = ownTrace.calls[index];
    const sweepCall = sweepTrace.calls[index];
    const expectedReturned = index === deadCallIndex ? null : ownCall.returned;

    if (sweepCall?.label !== ownCall.label || !isDeepStrictEqual(sweepCall.returned, expectedReturned)) return { kind: 'call', call: ownCall };
    if (index === deadCallIndex) return null;
  }
  return null;
}

/**
 * @param {TraceChildCall} ownChildCall
 * @param {TraceChildCall | undefined} sweepChildCall
 * @returns {boolean} True when the sweep simulation makes the child call with the target and the outcome of the own one.
 */
function isSameChildCall(ownChildCall, sweepChildCall) {
  return sweepChildCall?.name === ownChildCall.name && sweepChildCall.scriptPath === ownChildCall.scriptPath && isDeepStrictEqual(sweepChildCall.outcome, ownChildCall.outcome);
}
