import { formatCount } from './format-count.js';
import { formatHiddenCharacters } from './format-hidden-characters.js';

/** @typedef {import('./probe.js').ProbeWriteResult} ProbeWriteResult */
/** @typedef {import('./probe.js').ProbeCheckResult} ProbeCheckResult */
/** @typedef {import('./find-fact-differences.js').FactDifference} FactDifference */

/**
 * Writes what `dwfb probe` prints, and reads no disk and prints nothing.
 * @param {ProbeWriteResult | ProbeCheckResult} result
 * @returns {string} Each line with its line end. For a written script one line. For a check three lines per
 *   difference, then a line that counts the expected facts that differ apart from the facts only the report holds.
 */
export function formatProbeText(result) {
  if (!('differences' in result)) {
    return `Wrote the probe script to ${result.out}. Run it as a workflow in Claude Code, save the result as JSON, and pass that file to dwfb probe --check.\n`;
  }
  const { report, runtime, factCount, differences } = result;
  const lines = differences.flatMap(formatDifferenceLines);
  const unknownCount = differences.filter(({ expected }) => expected === null).length;
  const differingCount = differences.length - unknownCount;
  const unknownClause = unknownCount === 0 ? '' : `, and the report holds ${formatCount(unknownCount, 'fact')} that this version of dwfb does not know`;

  if (differences.length === 0) lines.push(`${report}: ${formatCount(factCount, 'fact')}, each as on Claude Code ${runtime}.`);
  else lines.push(`${report}: ${differingCount} of ${formatCount(factCount, 'fact')} differ from Claude Code ${runtime}${unknownClause}.`);

  return lines.map((line) => `${line}\n`).join('');
}

/**
 * @param {FactDifference} difference
 * @returns {string[]} The fact, then its text in the report, then its expected text. The fact and each text are
 *   quoted, so that a leading or trailing space and an empty text show.
 */
function formatDifferenceLines({ fact, runtime, expected }) {
  const runtimeText = runtime === null ? 'not in the report' : quote(runtime);
  const expectedText = expected === null ? 'not known to this version of dwfb' : quote(expected);

  return [quote(fact), `  runtime:  ${runtimeText}`, `  expected: ${expectedText}`];
}

/**
 * @param {string} text A fact or its text, which the probe report or this tool holds.
 * @returns {string} The text in double quotes, with each character a terminal does not show as its escape.
 */
function quote(text) {
  return `"${formatHiddenCharacters(text)}"`;
}
