import { parseArgs } from 'node:util';
import { findConfigTargets } from './find-config-targets.js';
import { findScriptTarget } from './find-script-target.js';
import { findScriptUsageProblem } from './find-script-usage-problem.js';
import { loadTargetScenarios } from './load-target-scenarios.js';
import { EXIT_FINDINGS, EXIT_SUCCESS, printCommandFailure, printResult, printUsageError } from './print-result.js';

const TARGET_OPTIONS = Object.freeze({
  scenarios: { type: 'string' },
  config: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean' },
});

/**
 * @template {{ ok: boolean }} R
 * @typedef {object} TargetCommand
 * @property {string} command The command as its messages name it, such as `dwfb cover`.
 * @property {string} verb What the command does to a script, as findScriptUsageProblem takes it.
 * @property {string} usage
 * @property {(options: { script: string, scenarios: string }) => Promise<R>} readResult The library function of the command.
 * @property {(targets: { scenarios: string, result: R }[], isSuccess: boolean) => object} formatJson
 * @property {(results: R[]) => string} formatText
 */

/**
 * Runs `dwfb cover` or `dwfb sweep`. It calls the library function of the command for one script, or for each
 * workflow of the config file that has scenarios, then prints the text or the `--json` object of every result.
 * @template {{ ok: boolean }} R
 * @param {string[]} args
 * @param {TargetCommand<R>} targetCommand
 * @returns {Promise<number>}
 */
export async function runTargetCommand(args, { command, verb, usage, readResult, formatJson, formatText }) {
  let parsed = null;
  let problem = null;
  let targets = null;
  const resultTargets = [];

  try {
    parsed = parseArgs({ args, options: TARGET_OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    if (!String(error.code).startsWith('ERR_PARSE_ARGS')) throw error;
    return printUsageError(command, `${error.message}\n\n${usage}`);
  }

  const { values, positionals } = parsed;
  const [script] = positionals;
  if (values.help) return printResult(usage);
  problem = findScriptUsageProblem(values, positionals, verb);
  if (problem !== null) return printUsageError(command, `${problem}.\n\n${usage}`);

  // Every script gets its result before any result prints, so a usage error of a later script prints no result.
  try {
    targets = script === undefined ? await findConfigTargets(values.config) : [await findScriptTarget(script, values.scenarios, values.config)];
    for (const target of targets) {
      // loadTargetScenarios names the workflow of a scenarios file that does not load, which the library function cannot name.
      await loadTargetScenarios(target);
      resultTargets.push({ scenarios: target.scenariosFile, result: await readResult({ script: target.script, scenarios: target.scenariosFile }) });
    }
  } catch (error) {
    return printCommandFailure(command, error);
  }

  const results = resultTargets.map(({ result }) => result);
  const isSuccess = results.every((result) => result.ok);
  const exitCode = isSuccess ? EXIT_SUCCESS : EXIT_FINDINGS;
  if (values.json) return printResult(`${JSON.stringify(formatJson(resultTargets, isSuccess), null, 2)}\n`, exitCode);
  return printResult(formatText(results), exitCode);
}
