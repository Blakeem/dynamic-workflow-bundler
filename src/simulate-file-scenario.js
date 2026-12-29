import { formatCallName } from './find-scripted-return.js';
import { quoteText } from './format-hidden-characters.js';
import { checkScenario, simulateCheckedScript } from './simulate.js';
import { UsageError } from './usage-error.js';

/**
 * Simulates one scenario of a scenarios file. Rejects with a UsageError that names the script, the scenario,
 * the scenarios file and any dead call for each problem of the scenario that `simulate()` rejects for, with that
 * rejection as its `cause`, since `simulate()` names neither the scenario nor its file, such as for a respond
 * function that throws.
 * @param {string} script The path of the workflow script as the user gave it, which the message names.
 * @param {import('./validate.js').CheckedScript} checkedScript The one read of that script, which every scenario
 *   runs against.
 * @param {import('./check-scenarios.js').FileScenario} fileScenario
 * @param {string} scenariosFile The scenarios file, as the message names it.
 * @param {import('./simulate.js').TraceCall | null} [deadCall] The call of the scenario's own simulation that gets
 *   null in place of its scripted return, which the message also names, or null for none.
 * @returns {Promise<import('./simulate.js').Trace>}
 */
export async function simulateFileScenario(script, checkedScript, { name, scenario }, scenariosFile, deadCall = null) {
  const deadText = deadCall === null ? '' : ` and ${formatCallName(deadCall)} dead`;

  try {
    // The code of an earlier scenario may have changed this one after the scenarios file was checked.
    checkScenario(scenario);
    return await simulateCheckedScript(checkedScript, scenario, deadCall === null ? null : deadCall.index);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    const failure = new UsageError(`The simulation of ${script} with the scenario ${quoteText(name)} of ${scenariosFile}${deadText} cannot run. ${error.message}`);
    failure.cause = error;
    throw failure;
  }
}
