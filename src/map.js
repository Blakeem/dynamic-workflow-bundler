import { buildFlowGraph } from './build-flow-graph.js';
import { CONTRACT_RUNTIME_VERSION } from './contract.js';
import { loadScenarios } from './load-scenarios.js';
import { PARSE_OPTIONS, parseSource } from './parse-source.js';
import { readMetaValue } from './read-meta-value.js';
import { readRoles } from './read-roles.js';
import { readScenariosOptions } from './read-scenarios-options.js';
import { readThrowSites } from './read-throw-sites.js';
import { simulateFileScenario } from './simulate-file-scenario.js';
import { checkScriptFile } from './validate.js';

/** @typedef {import('./build-flow-graph.js').FlowGraph} FlowGraph */
/** @typedef {import('./build-flow-graph.js').UnmappedScenario} UnmappedScenario */

/**
 * @typedef {object} MapOptions
 * @property {string} script The workflow script, as `validate()` takes it.
 * @property {string} scenarios The scenarios file, relative to the working directory or absolute.
 */

/**
 * @typedef {object} MapResult
 * @property {boolean} ok True when the graph holds the path of every scenario.
 * @property {string} script The script, as `validate()` names it.
 * @property {string} runtime The Claude Code version the simulations stand in for.
 * @property {FlowGraph | null} graph Null when a scenario is unmapped.
 * @property {UnmappedScenario[]} unmapped Each scenario the graph cannot hold, in file order.
 */

/**
 * Simulates every scenario of a scenarios file against one workflow script and folds the traces into one
 * graph of every path they reach, and writes and prints nothing.
 * Rejects with a UsageError for options of another shape, and for each problem that `loadScenarios()` and
 * `simulate()` reject for. A rejection of `simulate()` names the scenario and the scenarios file.
 * @param {MapOptions} options
 * @returns {Promise<MapResult>}
 */
export async function map(options = /** @type {MapOptions} */ ({})) {
  const { script, scenarios } = readScenariosOptions(options, 'map()');
  const fileScenarios = await loadScenarios(scenarios);

  return mapCheckedScript(script, await checkScriptFile(script), fileScenarios, scenarios);
}

/**
 * Maps as map() does and reads no file, so that `dwfb map` gives the flow map, its title and the findings of a
 * refused script from one text of the script.
 * @param {string} script The path of the script as the user gave it.
 * @param {import('./validate.js').CheckedScript} checkedScript
 * @param {import('./check-scenarios.js').FileScenario[]} fileScenarios
 * @param {string} scenarios The scenarios file, as a message names it.
 * @returns {Promise<MapResult>}
 */
export async function mapCheckedScript(script, checkedScript, fileScenarios, scenarios) {
  const { scriptPath, text, findings } = checkedScript;
  // A refused script does not run, so each of its scenarios is unmapped and no reader needs its tree.
  const scriptShape = findings.length === 0 ? readScriptShape(/** @type {string} */ (text)) : { roles: [], throwSites: [], phases: [] };
  const simulations = [];

  for (const fileScenario of fileScenarios) {
    const { name, when, endState } = fileScenario;

    simulations.push({ name, when, endState, trace: await simulateFileScenario(script, checkedScript, fileScenario, scenarios) });
  }
  const { graph, unmapped } = buildFlowGraph({ ...scriptShape, runs: simulations });

  return { ok: unmapped.length === 0, script: scriptPath, runtime: CONTRACT_RUNTIME_VERSION, graph, unmapped };
}

/**
 * @param {string} text A script that breaks no rule of the contract, so it parses.
 * @returns {{ roles: string[], throwSites: import('./read-throw-sites.js').ThrowSite[], phases: unknown[] }}
 */
function readScriptShape(text) {
  const program = parseSource(text, PARSE_OPTIONS);
  const meta = readMetaValue(program);

  return { roles: readRoles(program), throwSites: readThrowSites(program, text), phases: Array.isArray(meta?.phases) ? meta.phases : [] };
}
