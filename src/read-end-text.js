import { readReturnedStatus } from './read-returned-status.js';

/**
 * @param {Extract<import('./simulate.js').TraceEnd, { kind: 'returned' | 'threw' }>} end
 * @returns {string} The status that readReturnedStatus gives for a simulation that returned, or '' for none, and
 *   `<name>: <message>` for a simulation that threw.
 */
export function readEndText(end) {
  if (end.kind === 'threw') return `${end.name}: ${end.message}`;
  return readReturnedStatus(end.value) ?? '';
}
