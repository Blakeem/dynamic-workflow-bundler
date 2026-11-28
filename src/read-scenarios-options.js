import { isObject } from './is-object.js';
import { UsageError } from './usage-error.js';

const SCENARIOS_OPTION_KEYS = Object.freeze(['script', 'scenarios']);

/**
 * Reads the options of a library function that takes a workflow script and a scenarios file.
 * @param {unknown} options
 * @param {string} functionName The function as its messages name it, such as `cover()`.
 * @param {readonly string[]} [extraKeys] The other keys the function takes, which the caller reads.
 * @returns {{ script: string, scenarios: string }}
 */
export function readScenariosOptions(options, functionName, extraKeys = []) {
  // A misspelled key such as `scenario` would otherwise read as a missing scenarios file.
  const optionKeys = new Set([...SCENARIOS_OPTION_KEYS, ...extraKeys]);

  if (!isObject(options)) throw new UsageError(`${functionName} takes an options object`);
  const unknownKey = Object.keys(options).find((key) => !optionKeys.has(key));
  if (unknownKey !== undefined) throw new UsageError(`${functionName} takes no option ${unknownKey}`);
  const { script, scenarios } = options;
  if (typeof script !== 'string' || script === '') throw new UsageError(`${functionName} needs script, the path of a workflow script`);
  if (typeof scenarios !== 'string' || scenarios === '') throw new UsageError(`${functionName} needs scenarios, the path of a scenarios file`);
  return { script, scenarios };
}
