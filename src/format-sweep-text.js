import { formatCount } from './format-count.js';
import { formatFinding } from './format-finding.js';
import { formatHiddenCharacters } from './format-hidden-characters.js';
import { formatUnreadLine } from './format-unread-line.js';

/** @typedef {import('./sweep.js').SweepResult} SweepResult */
/** @typedef {import('./build-sweep.js').RoleSweep} RoleSweep */

/**
 * Writes what `dwfb sweep` prints, and reads no disk and prints nothing.
 * @param {SweepResult[]} results In the order swept.
 * @returns {string} Each line with its line end. For each script: its findings, a line per unread scenario, then
 *   for a script with no unread scenario its count of roles and a line per role.
 */
export function formatSweepText(results) {
  return results.flatMap(formatScriptLines).map((line) => `${line}\n`).join('');
}

/**
 * @param {SweepResult} result
 * @returns {string[]}
 */
function formatScriptLines({ script, roles, findings, unread }) {
  const lines = [...findings.map(formatFinding), ...unread.map((unreadScenario) => formatUnreadLine(script, unreadScenario))];

  // sweep() gives null roles when a scenario is unread, since no sweep simulation runs then.
  if (roles === null) return lines;
  lines.push(`${script}: ${formatCount(roles.length, 'role')}`, ...roles.map(formatRoleLine));

  return lines;
}

/**
 * @param {RoleSweep} roleSweep
 * @returns {string} Such as `  fix: shown, call 0 of "fixed"` or `  fix: not tested` for a role with no dead call.
 */
function formatRoleLine({ role, scenario, call, shown }) {
  const roleText = formatHiddenCharacters(role);

  if (scenario === null) return `  ${roleText}: not tested`;
  return `  ${roleText}: ${shown ? 'shown' : 'not shown'}, call ${call} of "${formatHiddenCharacters(scenario)}"`;
}
