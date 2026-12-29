import { buildSweep } from './build-sweep.js';
import { CONTRACT_RUNTIME_VERSION } from './contract.js';
import { findDeadCall } from './find-dead-call.js';
import { listUnreadScenarios } from './list-unread-scenarios.js';
import { loadScenarios } from './load-scenarios.js';
import { readScenariosOptions } from './read-scenarios-options.js';
import { readSweptRoles } from './read-swept-roles.js';
import { simulateFileScenario } from './simulate-file-scenario.js';
import { checkScriptFile } from './validate.js';

/** @typedef {import('./build-sweep.js').RoleSweep} RoleSweep */
/** @typedef {import('./list-unread-scenarios.js').UnreadScenario} UnreadScenario */
/** @typedef {import('./finding.js').Finding} Finding */

/**
 * @typedef {object} SweepOptions
 * @property {string} script The workflow script, as `validate()` takes it.
 * @property {string} scenarios The scenarios file, relative to the working directory or absolute.
 */

/**
 * @typedef {object} SweepResult
 * @property {boolean} ok True when `findings` and `unread` are both empty.
 * @property {string} script The script, as `validate()` names it.
 * @property {string} runtime The Claude Code version the simulations stand in for.
 * @property {number} scenarioCount The count of scenarios of the scenarios file.
 * @property {RoleSweep[] | null} roles One per role that no `// @unreached` comment marks, in the order readRoles
 *   gives. Null when a scenario is unread.
 * @property {Finding[]} findings Each misplaced dead-agent comment, each with no text, each role with no such comment,
 *   and each role whose death the sweep cannot test or the script does not show as its directives say, sorted by
 *   line, then column. Each finding's `file` is `script`. For a refused script, its contract findings alone.
 * @property {UnreadScenario[]} unread Each scenario whose simulation stopped or whose script was refused, in file order.
 */

/**
 * Simulates every scenario of a scenarios file against one workflow script, then simulates one scenario again per
 * role with one call of the role dead. Reports each role with no `// @dead-agent-end` or `// @dead-agent-log`
 * comment, and each role whose death the script does not show as those comments say. Writes and prints nothing.
 * Rejects with a UsageError for options of another shape, and for each problem that `loadScenarios()` and
 * `simulate()` reject for. A rejection of `simulate()` names the scenario and the scenarios file, and the dead
 * call of a sweep simulation.
 * @param {SweepOptions} options
 * @returns {Promise<SweepResult>}
 */
export async function sweep(options = /** @type {SweepOptions} */ ({})) {
  const { script, scenarios } = readScenariosOptions(options, 'sweep()');
  const fileScenarios = await loadScenarios(scenarios);
  const checkedScript = await checkScriptFile(script);
  const { scriptPath, text, findings: contractFindings } = checkedScript;
  const runs = [];
  const sweeps = [];

  for (const fileScenario of fileScenarios) runs.push({ name: fileScenario.name, trace: await simulateFileScenario(script, checkedScript, fileScenario, scenarios) });

  const unread = listUnreadScenarios(runs);
  const head = { script: scriptPath, runtime: CONTRACT_RUNTIME_VERSION, scenarioCount: runs.length };

  // A dead call picked from some of the scenarios could miss the one whose end a dead agent changes.
  if (contractFindings.length > 0 || unread.length > 0) return { ok: false, ...head, roles: null, findings: contractFindings, unread };

  const { roles, sweptRoles, problems } = readSweptRoles(/** @type {string} */ (text));

  for (const sweptRole of sweptRoles) {
    const deadCall = findDeadCall(sweptRole, roles, runs);

    if (deadCall === null) {
      sweeps.push(null);
      continue;
    }
    const trace = await simulateFileScenario(script, checkedScript, fileScenarios[deadCall.runIndex], scenarios, deadCall.call);

    // The compile of the script can run out of stack in this simulation and not in an earlier one, since the depth
    // that overflows it shifts from run to run.
    if (trace.end.kind === 'refused') return { ok: false, ...head, roles: null, findings: trace.end.findings, unread: listUnreadScenarios([{ name: runs[deadCall.runIndex].name, trace }]) };
    sweeps.push({ deadCall, trace });
  }

  const { roles: roleSweeps, findings } = buildSweep({ file: scriptPath, sweptRoles, problems, runs, sweeps });

  return { ok: findings.length === 0, ...head, roles: roleSweeps, findings, unread };
}
