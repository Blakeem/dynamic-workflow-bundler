import { fileURLToPath } from 'node:url';
import { isObject } from './is-object.js';

/** The `probe` of every probe report, which the probe script returns. */
export const PROBE_NAME = 'dwfb-runtime-probe';
/** The `version` the probe script returns. A report of another version holds the facts of another script. */
export const PROBE_VERSION = 1;
/** The probe script that dwfb probe writes, which the package ships under `probes/`. */
export const PROBE_SCRIPT_FILE = fileURLToPath(new URL('../probes/runtime-probe.js', import.meta.url));
/** The start of the probe script's text. dwfb probe replaces an existing file only when its text starts with it. */
export const PROBE_SCRIPT_START = `export const meta = { name: '${PROBE_NAME}'`;

/**
 * Reads no disk.
 * @param {unknown} value
 * @returns {value is { probe: string, version: unknown, facts: Record<string, string> }} True for an object whose
 *   `probe` is PROBE_NAME and whose `facts` is an object of strings, whatever its `version`.
 */
export function isProbeReport(value) {
  return isObject(value) && value.probe === PROBE_NAME && isObject(value.facts) && Object.values(value.facts).every((text) => typeof text === 'string');
}
