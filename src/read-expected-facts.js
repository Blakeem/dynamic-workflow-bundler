import { findExpectedFacts } from './find-expected-facts.js';
import { PROBE_SCRIPT_FILE } from './probe-script.js';
import { simulate } from './simulate.js';

/**
 * Simulates the probe script with no scripted return, which reads the probe script and no other file.
 * Rejects as findExpectedFacts() throws.
 * @returns {Promise<Record<string, string>>} As findExpectedFacts() gives them.
 */
export async function readExpectedFacts() {
  return findExpectedFacts(await simulate({ script: PROBE_SCRIPT_FILE, scenario: {} }));
}
