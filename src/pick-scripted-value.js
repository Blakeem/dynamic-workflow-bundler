import { formatCount } from './format-count.js';
import { quoteText } from './format-hidden-characters.js';
import { isStackOverflowError } from './is-stack-overflow-error.js';

const ignoreRejection = () => {};

/**
 * @template Answered A call or a child call, which the scenario key answers.
 * @typedef {object} PickRule How the values of one scenario key, such as respond, reach what it answers.
 * @property {string} scenarioKey Such as `respond`.
 * @property {string} valueNoun One value the scenario key gives, such as `scripted return`.
 * @property {string} earlierAnsweredText Such as `earlier calls`.
 * @property {(keys: string[], answered: Answered) => string | null} findKey The key that decides it, or null.
 * @property {string} noKeyMessage Why the scenario key gives no value when no key decides it.
 */

/**
 * @typedef {object} PickedValue
 * @property {unknown} value What the scenario key gives, or undefined for no value.
 * @property {string} source What gives it, as a message names it, such as `key "review" of respond`.
 * @property {string | null} unansweredMessage Why the scenario key gives no value, when no source gives one.
 */

/**
 * Picks the value that a scenario key gives one call or child call, and reads no disk.
 * For an object, the key that the rule finds decides, and a list gives its element at the count of earlier ones
 * that the key decided. A function, as the scenario key or as a key's value, is called with copies of the one it
 * answers and of the earlier ones, and what it returns is the value. When those copies run out of stack, the
 * function gets no call and the scenario key gives no value.
 * Throws what such a function throws.
 * @template Answered
 * @param {Function | Record<string, unknown> | undefined} scripted The value of the scenario key.
 * @param {Answered} answered
 * @param {Answered[]} earlierAnswered In the order the simulation made them.
 * @param {string} answeredName As a message names it, such as `call 2 (label "review")`.
 * @param {PickRule<Answered>} rule
 * @returns {PickedValue}
 */
export function pickScriptedValue(scripted, answered, earlierAnswered, answeredName, rule) {
  if (typeof scripted === 'function') return callScriptedFunction(scripted, `the ${rule.scenarioKey} function`, answered, earlierAnswered, answeredName, rule);

  const keys = Object.keys(scripted ?? {});
  const key = rule.findKey(keys, answered);

  if (key === null) return { value: undefined, source: rule.scenarioKey, unansweredMessage: rule.noKeyMessage };

  const keyValue = /** @type {Record<string, unknown>} */ (scripted)[key];
  const keyName = `key ${quoteText(key)}`;

  if (typeof keyValue === 'function') return callScriptedFunction(keyValue, `the function of ${keyName}`, answered, earlierAnswered, answeredName, rule);
  if (!Array.isArray(keyValue)) return { value: keyValue, source: `${keyName} of ${rule.scenarioKey}`, unansweredMessage: null };

  const useIndex = earlierAnswered.filter((earlier) => rule.findKey(keys, earlier) === key).length;

  if (useIndex >= keyValue.length) return { value: undefined, source: `the list of ${keyName}`, unansweredMessage: formatListEndMessage(keyName, keyValue.length, answeredName, rule) };
  return { value: keyValue[useIndex], source: `element ${useIndex} of the list of ${keyName}`, unansweredMessage: null };
}

/**
 * @template Answered
 * @param {string} keyName Such as `key "review"`.
 * @param {number} listLength
 * @param {string} answeredName
 * @param {PickRule<Answered>} rule
 * @returns {string}
 */
function formatListEndMessage(keyName, listLength, answeredName, rule) {
  const addText = `Add a ${rule.valueNoun} to the list`;

  if (listLength === 0) return `The list of ${keyName} is empty, so it has none for ${answeredName}. ${addText}`;
  return `The list of ${keyName} holds ${formatCount(listLength, rule.valueNoun)}, which ${rule.earlierAnsweredText} used up, so it has none for ${answeredName}. ${addText}`;
}

/**
 * @template Answered
 * @param {Function} scriptedFunction
 * @param {string} source
 * @param {Answered} answered
 * @param {Answered[]} earlierAnswered
 * @param {string} answeredName
 * @param {PickRule<Answered>} rule
 * @returns {PickedValue}
 */
function callScriptedFunction(scriptedFunction, source, answered, earlierAnswered, answeredName, rule) {
  let answeredCopy = null;
  let earlierCopy = null;
  let value;

  // Copies, so a function that changes what it gets changes no call or child call of the trace.
  try {
    answeredCopy = structuredClone(answered);
    earlierCopy = structuredClone(earlierAnswered);
  } catch (error) {
    if (!isStackOverflowError(error)) throw error;
    const message = `The simulator cannot give ${source} copies of ${answeredName} and the ${rule.earlierAnsweredText}, since they nest deeper than it can copy, such as for options or args that the script nests deep. Nest them less deep`;
    return { value: undefined, source, unansweredMessage: message };
  }
  value = scriptedFunction(answeredCopy, earlierCopy);
  // The wrong-type stop drops a promise, so its rejection must not reach the process as unhandled.
  if (value instanceof Promise) Promise.prototype.then.call(value, undefined, ignoreRejection);
  return { value, source, unansweredMessage: null };
}
