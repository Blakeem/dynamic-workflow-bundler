import { findRole } from './find-role.js';
import { readEndText } from './read-end-text.js';

/** @typedef {import('./simulate.js').TraceCall} TraceCall */

/**
 * @typedef {object} DeadCall The call of a scenario's own simulation that the sweep simulation gives null.
 * @property {number} runIndex The index of the scenario in the scenarios file.
 * @property {TraceCall} call The call as the own simulation records it.
 */

/**
 * Walks the scenarios in file order and the calls of each own simulation in call order, and gives the first call
 * of the role whose scripted return is no null, in a simulation whose end text holds none of the role's end texts.
 * @param {import('./read-swept-roles.js').SweptRole} sweptRole
 * @param {string[]} roles Every role of the script, as readRoles gives them.
 * @param {{ trace: import('./simulate.js').Trace }[]} runs The own simulation of each scenario, in file order, each
 *   one that returned or threw.
 * @returns {DeadCall | null} Null when no call meets the three conditions.
 */
export function findDeadCall({ role, endTexts }, roles, runs) {
  for (const [runIndex, { trace }] of runs.entries()) {
    const ownEndText = readEndText(/** @type {Parameters<typeof readEndText>[0]} */ (trace.end));
    const call = endTexts.some((endText) => ownEndText.includes(endText)) ? undefined : trace.calls.find((traceCall) => isLiveCallOf(traceCall, role, roles));

    if (call !== undefined) return { runIndex, call };
  }
  return null;
}

/**
 * @param {TraceCall} call
 * @param {string} role
 * @param {string[]} roles
 * @returns {boolean} True for a call of the role that got a scripted return that is no null.
 */
function isLiveCallOf(call, role, roles) {
  return findRole(call.label, roles) === role && Object.hasOwn(call, 'returned') && call.returned !== null;
}
