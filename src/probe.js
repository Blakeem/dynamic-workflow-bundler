import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkExistingFile } from './check-existing-file.js';
import { checkOutPath } from './check-out-path.js';
import { CONTRACT_RUNTIME_VERSION } from './contract.js';
import { isFolderPath } from './display-path.js';
import { findFactDifferences } from './find-fact-differences.js';
import { isObject } from './is-object.js';
import { PROBE_SCRIPT_FILE, PROBE_SCRIPT_START } from './probe-script.js';
import { readExpectedFacts } from './read-expected-facts.js';
import { readProbeReport } from './read-probe-report.js';
import { UsageError } from './usage-error.js';
import { writeScript } from './write-script.js';

/** @typedef {import('./find-fact-differences.js').FactDifference} FactDifference */

// A misspelled key such as `output` would otherwise read as a missing option.
const PROBE_OPTION_KEYS = new Set(['out', 'report']);

/**
 * @typedef {object} ProbeOptions Exactly one of `out` and `report`.
 * @property {string} [out] The path to write the probe script to, relative to the working directory or absolute.
 * @property {string} [report] A JSON file that holds a probe report, relative to the working directory or
 *   absolute: the value a run of the probe script returned, or the output of the Workflow tool, which holds
 *   that value under `result`.
 */

/**
 * @typedef {object} ProbeWriteResult
 * @property {true} ok
 * @property {string} runtime The Claude Code version the simulator stands in for.
 * @property {string} out The path as the caller gave it.
 * @property {number} factCount The count of facts the probe script returns.
 */

/**
 * @typedef {object} ProbeCheckResult
 * @property {boolean} ok True when `differences` is empty.
 * @property {string} runtime The Claude Code version the simulator stands in for.
 * @property {string} report The path as the caller gave it.
 * @property {number} factCount The count of expected facts.
 * @property {FactDifference[]} differences
 */

/**
 * With `out`, writes the probe script, a workflow script that starts no agent and returns facts about the
 * runtime that runs it. With `report`, compares the facts of a run of the probe script with the facts that a
 * simulation of it gives, with the text of `globals: own names` that the runtime's own global names give. Prints
 * nothing.
 * Rejects with a UsageError for options of another shape, for an `out` that ends in a path separator or a `.`
 * or `..` segment, names a folder or a path inside a file, or names an existing file whose text does not start
 * as the probe script does, and for each problem that readProbeReport() rejects for.
 * @param {ProbeOptions} options
 * @returns {Promise<ProbeWriteResult | ProbeCheckResult>}
 */
export async function probe(options = /** @type {ProbeOptions} */ ({})) {
  const { out, report } = readProbeOptions(options);

  if (out !== undefined) return writeProbeScript(out);
  return checkProbeReport(/** @type {string} */ (report));
}

/**
 * @param {unknown} options
 * @returns {{ out?: string, report?: string }} Exactly one of the two, a string of 1 or more characters.
 */
function readProbeOptions(options) {
  if (!isObject(options)) throw new UsageError('probe() takes an options object');
  const unknownKey = Object.keys(options).find((key) => !PROBE_OPTION_KEYS.has(key));
  if (unknownKey !== undefined) throw new UsageError(`probe() takes no option ${unknownKey}`);
  const { out, report } = options;
  if (out !== undefined && report !== undefined) throw new UsageError('probe() takes out or report, not both');
  if (out === undefined && report === undefined) {
    throw new UsageError('probe() needs out, the path to write the probe script to, or report, the path of a probe report');
  }
  if (out !== undefined && (typeof out !== 'string' || out === '')) throw new UsageError('probe() takes out as a path string of 1 or more characters');
  if (report !== undefined && (typeof report !== 'string' || report === '')) throw new UsageError('probe() takes report as a path string of 1 or more characters');
  return out !== undefined ? { out: /** @type {string} */ (out) } : { report: /** @type {string} */ (report) };
}

/**
 * @param {string} out
 * @returns {Promise<ProbeWriteResult>}
 */
async function writeProbeScript(out) {
  const outFile = resolve(out);

  if (isFolderPath(out)) throw new UsageError(`The out path ${out} names a folder. Name the probe script's file in it`);
  await checkOutPath(outFile, `The out path ${out}`);
  await checkExistingProbeScript(outFile, out);
  const factCount = Object.keys(await readExpectedFacts()).length;
  await writeScript(outFile, await readFile(PROBE_SCRIPT_FILE, 'utf8'));

  return { ok: true, runtime: CONTRACT_RUNTIME_VERSION, out, factCount };
}

/**
 * Throws a UsageError for an existing file at `out` that is no probe script.
 * @param {string} outFile The absolute path of `out`, which checkOutPath accepted.
 * @param {string} out The path as the caller gave it.
 */
async function checkExistingProbeScript(outFile, out) {
  const refusal = `The out file ${out} exists and is no probe script that dwfb probe wrote, so remove the file or name another one`;

  // The probe script is far smaller than READ_BYTE_LIMIT, which checkExistingFile relies on.
  await checkExistingFile(outFile, (text) => text.startsWith(PROBE_SCRIPT_START), refusal);
}

/**
 * @param {string} report
 * @returns {Promise<ProbeCheckResult>}
 */
async function checkProbeReport(report) {
  const { facts } = await readProbeReport(report);
  const expectedFacts = await readExpectedFacts();
  const differences = findFactDifferences(expectedFacts, facts);

  return { ok: differences.length === 0, runtime: CONTRACT_RUNTIME_VERSION, report, factCount: Object.keys(expectedFacts).length, differences };
}
