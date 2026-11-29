/**
 * @typedef {object} FactDifference
 * @property {string} fact
 * @property {string | null} runtime The fact's text in the probe report, or null for a fact the report lacks.
 * @property {string | null} expected The fact's expected text, or null for a fact that only the report holds.
 */

/**
 * Reads no disk. Compares each text as written.
 * @param {Record<string, string>} expectedFacts
 * @param {Record<string, string>} reportFacts The facts of a probe report.
 * @returns {FactDifference[]} One per expected fact whose text in the report differs or is missing, in the order
 *   of the expected facts, then one per fact that only the report holds, in the report's order.
 */
export function findFactDifferences(expectedFacts, reportFacts) {
  const differences = [];

  for (const [fact, expected] of Object.entries(expectedFacts)) {
    const runtime = Object.hasOwn(reportFacts, fact) ? reportFacts[fact] : null;

    if (runtime !== expected) differences.push({ fact, runtime, expected });
  }
  for (const [fact, runtime] of Object.entries(reportFacts)) {
    if (!Object.hasOwn(expectedFacts, fact)) differences.push({ fact, runtime, expected: null });
  }
  return differences;
}
