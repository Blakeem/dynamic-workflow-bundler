import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isFolderPath } from './display-path.js';
import { parseJson } from './find-json-error.js';
import { MISSING_FILE_CODES } from './missing-file-codes.js';
import { normalizeTextFile } from './normalize-source-text.js';
import { isProbeReport, PROBE_NAME, PROBE_VERSION } from './probe-script.js';
import { formatOversizeReason, READ_BYTE_LIMIT } from './read-byte-limit.js';
import { findPosition, replaceLoneCarriageReturns } from './source-position.js';
import { UsageError } from './usage-error.js';

/**
 * Reads a JSON file that holds a probe report: the value a run of the probe script returned, or the output of
 * the Workflow tool, which holds that value under `result`.
 * Rejects with a UsageError for a file that does not exist, that is not a file, that is larger than
 * READ_BYTE_LIMIT or cannot be read, that is no JSON or that holds no probe report, and for a probe report whose `version` is not PROBE_VERSION.
 * @param {string} report Relative to the working directory, or absolute. Each message names it in this form.
 * @returns {Promise<{ probe: string, version: number, facts: Record<string, string> }>}
 */
export async function readProbeReport(report) {
  const value = parseReportText(await readReportText(report), report);
  const probeReport = [value, value?.result].find(isProbeReport);

  if (probeReport === undefined) {
    throw new UsageError(`The probe report ${report} holds no object whose probe is ${PROBE_NAME} and whose facts are strings, as the probe script returns, at its top or under result`);
  }
  if (probeReport.version !== PROBE_VERSION) {
    throw new UsageError(
      `The probe report ${report} is of version ${JSON.stringify(probeReport.version)}, and this dwfb checks version ${PROBE_VERSION}. Write the probe script again with dwfb probe --out, run it again, and check its new report`,
    );
  }
  return /** @type {{ probe: string, version: number, facts: Record<string, string> }} */ (probeReport);
}

/**
 * @param {string} report
 * @returns {Promise<string>}
 */
async function readReportText(report) {
  let reportStats = null;

  try {
    reportStats = await stat(resolve(report));
  } catch (error) {
    if (MISSING_FILE_CODES.has(error.code)) throw new UsageError(`The probe report ${report} does not exist`);
    throw new UsageError(`The probe report ${report} cannot be read (${error.code})`);
  }
  if (isFolderPath(report) || !reportStats.isFile()) throw new UsageError(`The probe report ${report} is not a file`);
  if (reportStats.size > READ_BYTE_LIMIT) throw new UsageError(`The probe report ${report} is ${formatOversizeReason(reportStats.size)}`);
  try {
    return await readFile(resolve(report), 'utf8');
  } catch (error) {
    throw new UsageError(`The probe report ${report} cannot be read (${error.code})`);
  }
}

/**
 * @param {string} text
 * @param {string} report
 * @returns {any}
 */
function parseReportText(text, report) {
  // A JSON file that a Windows editor or shell saved may open with a byte order mark, which JSON.parse refuses.
  const normalizedText = normalizeTextFile(text);
  const { value, jsonError } = parseJson(normalizedText, `the probe report ${report}`);

  if (jsonError === null) return value;
  const { line, column } = findPosition(replaceLoneCarriageReturns(normalizedText), jsonError.offset);
  throw new UsageError(`The probe report ${report} is no JSON at line ${line}, column ${column}. ${jsonError.reason}`);
}
