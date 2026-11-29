import { createPlacedFinding } from './finding.js';
import { formatChildCallName } from './find-child-outcome.js';
import { findDivergedEvent } from './find-diverged-event.js';
import { formatCallName } from './find-scripted-return.js';
import { listNewLogLines } from './list-new-log-lines.js';
import { readEndText } from './read-end-text.js';
import { readReturnedStatus } from './read-returned-status.js';

/** @typedef {import('./finding.js').Finding} Finding */
/** @typedef {import('./simulate.js').Trace} Trace */
/** @typedef {import('./read-swept-roles.js').SweptRole} SweptRole */
/** @typedef {Extract<import('./simulate.js').TraceEnd, { kind: 'returned' | 'threw' }>} FinishedEnd */

// Findings of one place keep this order.
const RULE_ORDER = [
  'dead-agent-misplaced',
  'dead-agent-no-text',
  'dead-agent-unmarked',
  'dead-agent-untested',
  'dead-agent-diverged',
  'dead-agent-stopped',
  'dead-agent-end-missing',
  'dead-agent-log-missing',
];
const SHOWN_LINE_LENGTH = 120;

/**
 * @typedef {{ kind: 'returned', status: string | null }
 *   | { kind: 'threw', name: string, message: string }
 *   | { kind: 'stopped', reason: string, message: string }} SweepEnd How a sweep simulation ended. `status` is the
 *   status that readReturnedStatus gives, or null for none.
 */

/**
 * @typedef {object} RoleSweep
 * @property {string} role
 * @property {number} line The line of the value of the first `label` property that gives the role.
 * @property {number} column
 * @property {string[]} endTexts
 * @property {string[]} logTexts
 * @property {string | null} scenario The name of the scenario of the dead call, or null for a role with no dead call.
 * @property {number | null} call The index of the dead call in its scenario's own simulation.
 * @property {string | null} label The label of the dead call.
 * @property {SweepEnd | null} end
 * @property {string[] | null} newLogs Each new log line of the sweep simulation, in full.
 * @property {boolean} shown True when the role has 1 or more texts, its sweep simulation made the calls and the child
 *   calls of the own simulation up to the dead call and did not stop, and no text is missing.
 */

/**
 * @typedef {object} SweepSimulation
 * @property {import('./find-dead-call.js').DeadCall} deadCall
 * @property {Trace} trace The sweep simulation, with the dead call given null.
 */

/**
 * Checks that each sweep simulation shows the death of its dead call as the directives of the role say, and reads
 * no disk.
 * @param {object} input
 * @param {string} input.file The script, as `validate()` names it, which each finding names.
 * @param {SweptRole[]} input.sweptRoles As readSweptRoles gives them.
 * @param {import('./read-swept-roles.js').PlacedDirectiveProblem[]} input.problems As readSweptRoles gives them.
 * @param {{ name: string, trace: Trace }[]} input.runs The own simulation of each scenario, in file order.
 * @param {(SweepSimulation | null)[]} input.sweeps One per swept role, in its order, or null for a role with no dead call.
 * @returns {{ roles: RoleSweep[], findings: Finding[] }} `findings` sorted by line, then column, then rule, then the
 *   order of the texts.
 */
export function buildSweep({ file, sweptRoles, problems, runs, sweeps }) {
  const placedFindings = problems.map(({ rule, message, line, column }) => createPlacedFinding(rule, message, file, { line, column }));
  const roles = sweptRoles.map((sweptRole, index) => {
    const sweep = sweeps[index];
    const ownRun = sweep === null ? null : runs[sweep.deadCall.runIndex];
    const newLogs = sweep === null ? null : listNewLogLines(ownRun.trace.logs, sweep.trace.logs);
    const roleProblems = sweep === null ? readUntestedProblems(sweptRole) : readSweepProblems(sweptRole, sweep, ownRun, newLogs);

    for (const { rule, message } of roleProblems) placedFindings.push(createPlacedFinding(rule, message, file, sweptRole));
    return {
      ...sweptRole,
      scenario: ownRun?.name ?? null,
      call: sweep?.deadCall.call.index ?? null,
      label: sweep?.deadCall.call.label ?? null,
      end: sweep === null ? null : convertSweepEnd(sweep.trace.end),
      newLogs,
      shown: isMarkedRole(sweptRole) && sweep !== null && roleProblems.length === 0,
    };
  });
  // The sort is stable, so the findings of one rule at one place keep the order of the texts.
  const findings = placedFindings.sort((left, right) => left.line - right.line || left.column - right.column || RULE_ORDER.indexOf(left.rule) - RULE_ORDER.indexOf(right.rule));

  return { roles, findings };
}

/**
 * @param {SweptRole} sweptRole A role with no dead call.
 * @returns {{ rule: string, message: string }[]}
 */
function readUntestedProblems(sweptRole) {
  const { role, endTexts } = sweptRole;
  const untestedCondition = endTexts.length === 0 ? '' : ' in a simulation whose end holds no // @dead-agent-end text of the role';
  const untested = { rule: 'dead-agent-untested', message: `No scenario gives a call of the role "${role}" a scripted return that is no null${untestedCondition}, so the sweep makes no call of it dead` };

  return isMarkedRole(sweptRole) ? [untested] : [{ rule: 'dead-agent-unmarked', message: formatUnmarkedSentence(role) }, untested];
}

/**
 * @param {SweptRole} sweptRole
 * @param {SweepSimulation} sweep
 * @param {{ name: string, trace: Trace }} ownRun The own simulation of the scenario of the dead call.
 * @param {string[]} newLogs
 * @returns {{ rule: string, message: string }[]}
 */
function readSweepProblems(sweptRole, { deadCall, trace }, ownRun, newLogs) {
  const { role, endTexts, logTexts } = sweptRole;
  const deadText = `With ${formatCallName(deadCall.call)} of the scenario "${ownRun.name}" dead`;
  const isMarked = isMarkedRole(sweptRole);
  const divergedEvent = findDivergedEvent(ownRun.trace, trace, deadCall.call.index);
  const problems = [];

  // The end and the logs of a sweep simulation that diverged say nothing about the death of the dead call.
  if (divergedEvent !== null) {
    const divergedName = divergedEvent.kind === 'call' ? formatCallName(divergedEvent.call) : formatChildCallName(divergedEvent.childCall);
    const diverged = { rule: 'dead-agent-diverged', message: `${deadText}, the sweep simulation of the role "${role}" does not make ${divergedName} as the scenario's own simulation makes it, so the sweep tests no death of the role` };

    return isMarked ? [diverged] : [{ rule: 'dead-agent-unmarked', message: formatUnmarkedSentence(role) }, diverged];
  }
  if (!isMarked) problems.push({ rule: 'dead-agent-unmarked', message: `${formatUnmarkedSentence(role)}. ${deadText}, the simulation ${formatUnmarkedOutcome(ownRun.trace.end, trace.end, newLogs)}` });
  if (trace.end.kind === 'stopped') return [...problems, { rule: 'dead-agent-stopped', message: `${deadText}, the sweep of the role "${role}" stops. ${trace.end.message}` }];

  const sweepEnd = /** @type {FinishedEnd} */ (trace.end);
  const sweepEndText = readEndText(sweepEnd);

  for (const endText of endTexts) {
    if (!sweepEndText.includes(endText)) problems.push({ rule: 'dead-agent-end-missing', message: `${deadText}, the simulation ${formatEnds(sweepEnd)}, which does not hold "${endText}" of a // @dead-agent-end comment of the role "${role}"` });
  }
  for (const logText of logTexts) {
    if (!newLogs.some((line) => line.includes(logText))) problems.push({ rule: 'dead-agent-log-missing', message: `${deadText}, the simulation logs ${formatLogs(newLogs)}, and no new line holds "${logText}" of a // @dead-agent-log comment of the role "${role}"` });
  }
  return problems;
}

/**
 * @param {SweptRole} sweptRole
 * @returns {boolean} True when the role has 1 or more end texts or log texts.
 */
function isMarkedRole({ endTexts, logTexts }) {
  return endTexts.length > 0 || logTexts.length > 0;
}

/**
 * @param {string} role
 * @returns {string}
 */
function formatUnmarkedSentence(role) {
  return `No comment says how the script shows a dead agent of the role "${role}"`;
}

/**
 * @param {Trace['end']} ownEnd The end of the scenario's own simulation, which returned or threw.
 * @param {Trace['end']} sweepEnd
 * @param {string[]} newLogs
 * @returns {string}
 */
function formatUnmarkedOutcome(ownEnd, sweepEnd, newLogs) {
  if (sweepEnd.kind === 'stopped') return 'stops';
  const finishedEnd = /** @type {FinishedEnd} */ (sweepEnd);
  const isOwnEnd = finishedEnd.kind === ownEnd.kind && readEndText(finishedEnd) === readEndText(/** @type {FinishedEnd} */ (ownEnd));

  return `${formatEnds(finishedEnd)}${isOwnEnd ? ', as with no dead call,' : ''} and logs ${formatLogs(newLogs)}`;
}

/**
 * @param {FinishedEnd} end
 * @returns {string} Such as `throws Error: no review` or `returns the status "done"`.
 */
function formatEnds(end) {
  if (end.kind === 'threw') return `throws ${end.name}: ${end.message}`;
  const status = readReturnedStatus(end.value);
  return status === null ? 'returns no status' : `returns the status "${status}"`;
}

/**
 * @param {string[]} newLogs
 * @returns {string} Such as `no new line` or `the new line "<line>" and 2 more`.
 */
function formatLogs(newLogs) {
  if (newLogs.length === 0) return 'no new line';
  const firstLine = `the new line "${cutLine(newLogs[0])}"`;
  return newLogs.length === 1 ? firstLine : `${firstLine} and ${newLogs.length - 1} more`;
}

/**
 * @param {string} line
 * @returns {string} The line cut to its first SHOWN_LINE_LENGTH characters, with `...` when it is longer.
 */
function cutLine(line) {
  // A cut by code point keeps a surrogate pair whole.
  const characters = Array.from(line);

  return characters.length > SHOWN_LINE_LENGTH ? `${characters.slice(0, SHOWN_LINE_LENGTH).join('')}...` : line;
}

/**
 * @param {Trace['end']} end The end of a sweep simulation, which ran.
 * @returns {SweepEnd}
 */
function convertSweepEnd(end) {
  if (end.kind === 'stopped') return { kind: 'stopped', reason: end.reason, message: end.message };
  if (end.kind === 'threw') return { kind: 'threw', name: end.name, message: end.message };
  return { kind: 'returned', status: readReturnedStatus(/** @type {{ value: unknown }} */ (end).value) };
}
