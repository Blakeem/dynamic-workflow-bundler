import { AGENT_CALL_LIMIT, isPastCallLimit } from './contract.js';
import { formatChildCallName } from './find-child-outcome.js';
import { formatCallName } from './find-scripted-return.js';
import { formatCount } from './format-count.js';
import { formatFinding } from './format-finding.js';
import { formatHiddenCharacters, quoteText } from './format-hidden-characters.js';
import { formatThrownText } from './format-simulation-end.js';
import { formatTraceLine } from './format-trace-line.js';

const LATE_CALL_LINE = 'no return, since the script had settled and the scenario holds no usable scripted return for this call';
const LATE_CAP_LINE = `no return, since the script had settled and the call came after the cap of ${AGENT_CALL_LIMIT} agent() calls`;
const LATE_CHILD_CALL_LINE = 'no outcome, since the script had settled and the scenario holds no usable child outcome for this child call';
// Worded as describeKind() of find-non-json-value.js words a value of each type, with null and undefined by name.
const RETURNED_WORDS = Object.freeze({ object: 'an object', array: 'an array', number: 'a number', boolean: 'a boolean', null: 'null', undefined: 'undefined' });

/**
 * @param {import('./format-trace-line.js').Simulation} simulation
 * @param {import('./create-inspection.js').Inspection} inspection
 * @returns {string} The lines a person reads: for a refused script its findings and the line of how the
 *   simulation ended, else one call or one child call in full, else that line and then one line per event.
 *   That line is the line of `dwfb simulate` with no `FAILED ` mark.
 */
export function formatInspectionText(simulation, inspection) {
  const { end } = simulation.trace;

  if (end.kind === 'refused') return [...end.findings.map(formatFinding), formatTraceLine(simulation)].map((line) => `${line}\n`).join('');
  if (inspection.call !== undefined) return formatInspectionCallText(simulation, inspection.call, end);
  if (inspection.childCall !== undefined) return formatInspectionChildCallText(simulation, inspection.childCall, end);

  return [formatTraceLine(simulation), ...(inspection.events ?? []).map(formatEventLine)].map((line) => `${line}\n`).join('');
}

/**
 * @param {import('./create-inspection.js').InspectionEvent} event
 * @returns {string} One line, since each title, text, label, name, path and message goes through
 *   formatHiddenCharacters.
 */
function formatEventLine(event) {
  if (event.kind === 'phase') return `phase ${quoteText(event.title)}`;
  if (event.kind === 'log') return `log ${formatHiddenCharacters(event.text)}`;
  if (event.kind === 'child') return formatChildEventLine(event);
  return formatCallEventLine(event);
}

/**
 * @param {Extract<import('./create-inspection.js').InspectionEvent, { kind: 'child' }>} event
 * @returns {string} Such as `child call 0 (name "gather-docs"): returned an object.`
 */
function formatChildEventLine(event) {
  return `${formatChildCallName(event)}: ${formatOutcomePart(event)}.`;
}

/**
 * @param {Extract<import('./create-inspection.js').InspectionEvent, { kind: 'child' }>} event
 * @returns {string} Such as `returned a number`, `threw TypeError: no docs` or `no outcome`.
 */
function formatOutcomePart({ outcomeType, returnedType, returnedLength, thrown }) {
  if (outcomeType === 'none') return 'no outcome';
  if (outcomeType === 'threw') return formatThrownText(/** @type {{ name: string, message: string }} */ (thrown));
  return formatReturnedPart({ returnedType: /** @type {import('./create-inspection.js').ChildReturnedType} */ (returnedType), returnedLength });
}

/**
 * @param {Extract<import('./create-inspection.js').InspectionEvent, { kind: 'call' }>} event
 * @returns {string} Such as `call 0 (label "review"): prompt of 32 characters, returned an object.`
 */
function formatCallEventLine(event) {
  const parts = [];

  if (event.phase !== null) parts.push(`phase ${quoteText(event.phase)}`);
  if (event.group !== null) parts.push(formatGroupPart(event.group));
  parts.push(`prompt of ${formatCount(event.promptLength, 'character')}`, formatReturnedPart(event));

  return `${formatCallName(event)}: ${parts.join(', ')}.`;
}

/**
 * @param {import('./create-inspection.js').InspectionGroup} group
 * @returns {string} Such as `parallel 0 item 2` or `pipeline 1 item 0 stage 1`.
 */
function formatGroupPart({ index, kind, item, stage }) {
  return kind === 'parallel' ? `parallel ${index} item ${item}` : `pipeline ${index} item ${item} stage ${stage}`;
}

/**
 * @param {{ returnedType: 'none' | import('./create-inspection.js').ChildReturnedType, returnedLength: number | null }} event
 *   A call event, whose type is 'string', 'object', 'null' or 'none', or a child event that returned.
 * @returns {string}
 */
function formatReturnedPart({ returnedType, returnedLength }) {
  if (returnedType === 'string') return `returned a string of ${formatCount(/** @type {number} */ (returnedLength), 'character')}`;
  if (returnedType === 'none') return 'no return';
  return `returned ${RETURNED_WORDS[returnedType]}`;
}

/**
 * @param {import('./format-trace-line.js').Simulation} simulation
 * @param {import('./create-inspection.js').InspectionCall} call
 * @param {import('./simulate.js').TraceEnd} end
 * @returns {string}
 */
function formatInspectionCallText({ script, scenario }, call, end) {
  const { phase, group, opts, prompt } = call;
  const phaseLine = phase === null ? 'phase: none' : `phase: ${quoteText(phase)}`;
  // A trace gives null opts both for no options and for options JSON cannot hold, such as a BigInt.
  const optionsText = opts === null ? 'options: none, or options that JSON cannot hold\n' : `options:\n${JSON.stringify(opts, null, 2)}\n`;

  return [
    `${formatCallName(call)} of ${script} ${formatHiddenCharacters(scenario)}\n`,
    `${phaseLine}\n`,
    `${formatGroupLine(group)}\n`,
    optionsText,
    `prompt of ${formatCount(prompt.length, 'character')}:\n${formatWithLineEnd(prompt)}`,
    formatReturnedText(call, end),
  ].join('');
}

/**
 * @param {import('./create-inspection.js').InspectionGroup | null} group
 * @returns {string}
 */
function formatGroupLine(group) {
  if (group === null) return 'group: none';
  if (group.kind === 'parallel') return `group: parallel ${group.index}, item ${group.item} of ${group.items}`;
  return `group: pipeline ${group.index}, item ${group.item} of ${group.items}, stage ${group.stage} of ${group.stages}`;
}

/**
 * @param {import('./create-inspection.js').InspectionCall} call
 * @param {import('./simulate.js').TraceEnd} end
 * @returns {string}
 */
function formatReturnedText(call, end) {
  const isStoppedCall = end.kind === 'stopped' && 'call' in end && end.call === call.index;

  if (isStoppedCall) return `stopped: ${formatHiddenCharacters(end.message)}\n`;
  // Any other call with no returned key was made after the script settled, where a stop ends nothing.
  if (!Object.hasOwn(call, 'returned')) return isPastCallLimit(call.index) ? `${LATE_CAP_LINE}\n` : `${LATE_CALL_LINE}\n`;
  if (call.returned === null) return 'returned: null, an agent that died\n';
  if (typeof call.returned === 'string') return `returned a string of ${formatCount(call.returned.length, 'character')}:\n${formatWithLineEnd(call.returned)}`;
  return `returned:\n${JSON.stringify(call.returned, null, 2)}\n`;
}

/**
 * @param {import('./format-trace-line.js').Simulation} simulation
 * @param {import('./create-inspection.js').InspectionChildCall} childCall
 * @param {import('./simulate.js').TraceEnd} end
 * @returns {string}
 */
function formatInspectionChildCallText({ script, scenario }, childCall, end) {
  return [
    `${formatChildCallName(childCall)} of ${script} ${formatHiddenCharacters(scenario)}\n`,
    formatArgsText(childCall),
    formatOutcomeText(childCall, end),
  ].join('');
}

/**
 * @param {import('./create-inspection.js').InspectionChildCall} childCall
 * @returns {string}
 */
function formatArgsText(childCall) {
  if (!Object.hasOwn(childCall, 'args')) return 'args: none\n';
  // A trace gives null args both for the args null and for args JSON cannot hold, such as a BigInt.
  if (childCall.args === null) return 'args: null, or args that JSON cannot hold\n';
  return `args:\n${JSON.stringify(childCall.args, null, 2)}\n`;
}

/**
 * @param {import('./create-inspection.js').InspectionChildCall} childCall
 * @param {import('./simulate.js').TraceEnd} end
 * @returns {string}
 */
function formatOutcomeText(childCall, end) {
  const isStoppedChildCall = end.kind === 'stopped' && 'childCall' in end && end.childCall === childCall.index;
  const { outcome } = childCall;

  if (isStoppedChildCall) return `stopped: ${formatHiddenCharacters(end.message)}\n`;
  // Any other child call with no outcome was made after the script settled, where a stop ends nothing.
  if (outcome === undefined) return `${LATE_CHILD_CALL_LINE}\n`;
  if (outcome.kind === 'threw') return `${formatThrownText(outcome)}\n`;
  if (!Object.hasOwn(outcome, 'value')) return 'returned undefined\n';
  if (typeof outcome.value === 'string') return `returned a string of ${formatCount(outcome.value.length, 'character')}:\n${formatWithLineEnd(outcome.value)}`;
  return `returned:\n${JSON.stringify(outcome.value, null, 2)}\n`;
}

/**
 * @param {string} text
 * @returns {string} The text with a line end added when it ends with none, so the next line starts on its own line.
 */
function formatWithLineEnd(text) {
  return text.endsWith('\n') ? text : `${text}\n`;
}
