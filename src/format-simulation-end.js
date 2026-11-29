import { formatChildCallName } from './find-child-outcome.js';
import { formatCallName } from './find-scripted-return.js';
import { formatHiddenCharacters } from './format-hidden-characters.js';

/**
 * @param {import('./simulate.js').Trace} trace
 * @returns {string} How the simulation ended, such as `returned` or `threw TypeError: <message>`.
 */
export function formatSimulationEnd({ end, calls, childCalls }) {
  if (end.kind === 'returned' || end.kind === 'refused') return end.kind;
  if (end.kind === 'threw') return formatThrownText(end);
  if ('childCall' in end) return `stopped at ${formatChildCallName(childCalls[end.childCall])}: ${formatHiddenCharacters(end.message)}`;
  // The node-lacks-name stop comes before the script runs and the never-settles stop at no call, so neither names one.
  if (!('call' in end)) return `stopped: ${formatHiddenCharacters(end.message)}`;
  return `stopped at ${formatCallName(calls[end.call])}: ${formatHiddenCharacters(end.message)}`;
}

/**
 * @param {{ name: string, message: string }} thrown The error a script or a child threw.
 * @returns {string} Such as `threw TypeError: no docs`.
 */
export function formatThrownText({ name, message }) {
  return `threw ${formatHiddenCharacters(name)}: ${formatHiddenCharacters(message)}`;
}
