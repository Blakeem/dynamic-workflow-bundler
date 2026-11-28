import { isDeepStrictEqual } from 'node:util';

/** @typedef {import('./simulate.js').TraceCall} TraceCall */

/**
 * Finds the first call of a scenario's own simulation, up to its dead call, that the sweep simulation does not make
 * as the own simulation makes it. A respond that keeps state between simulations, such as a count at the top level
 * of the scenarios file, gives the second simulation other returns, so its dead call may be another call or none.
 * @param {TraceCall[]} ownCalls The calls of the scenario's own simulation.
 * @param {TraceCall[]} sweepCalls The calls of its sweep simulation.
 * @param {number} deadCallIndex The index of the dead call, a call of `ownCalls`.
 * @returns {TraceCall | null} The call of `ownCalls`, or null when the sweep simulation makes each call before the
 *   dead call with the label and the return of the own simulation, and the dead call with its label and null.
 */
export function findDivergedCall(ownCalls, sweepCalls, deadCallIndex) {
  for (const ownCall of ownCalls.slice(0, deadCallIndex + 1)) {
    const sweepCall = sweepCalls[ownCall.index];
    const expectedReturned = ownCall.index === deadCallIndex ? null : ownCall.returned;

    if (sweepCall?.label !== ownCall.label || !isDeepStrictEqual(sweepCall.returned, expectedReturned)) return ownCall;
  }
  return null;
}
