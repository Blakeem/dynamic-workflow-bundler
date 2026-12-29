import { simulateFileScenario } from '../src/simulate-file-scenario.js';

/**
 * @param {string} script The path of the script as the user gave it.
 * @param {import('../src/validate.js').CheckedScript} checkedScript
 * @param {import('../src/check-scenarios.js').FileScenario} fileScenario
 * @param {string} scenariosFile
 * @returns {Promise<import('../src/format-trace-line.js').Simulation>}
 */
export async function simulateScenario(script, checkedScript, fileScenario, scenariosFile) {
  const { name, expect } = fileScenario;
  const trace = await simulateFileScenario(script, checkedScript, fileScenario, scenariosFile);

  return { script: trace.script, scenario: name, expect, passed: trace.end.kind === expect, trace };
}
