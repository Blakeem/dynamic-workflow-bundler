import { capitalize } from './capitalize.js';
import { describeKind, findNonJsonValue, isPlainObject } from './find-non-json-value.js';
import { quoteText } from './format-hidden-characters.js';
import { isObject } from './is-object.js';
import { isStackOverflowError } from './is-stack-overflow-error.js';
import { isNestedTooDeep, NESTING_LIMIT_TEXT } from './nesting-limit.js';
import { pickScriptedValue } from './pick-scripted-value.js';

/** @typedef {import('./simulate.js').Children} Children */
/** @typedef {import('./simulate.js').TraceChildCall} TraceChildCall */
/** @typedef {Omit<TraceChildCall, 'outcome'>} PendingChildCall A child call that has no outcome yet. */
/** @typedef {import('./run-simulation.js').ChildOutcome} ChildOutcome */

const OUTCOME_FORM = '{ returns: <value> } or { throws: { name, message } }';
const THROWS_FORM = '{ name, message }, where message is a string and name is a string of 1 or more characters or absent for Error';
const THROWS_KEYS = new Set(['name', 'message']);
const DEFAULT_ERROR_NAME = 'Error';

/**
 * @typedef {{ kind: 'answered', outcome: ChildOutcome }
 *   | { kind: 'stopped', reason: 'child-unanswered' | 'child-wrong-type' | 'child-not-json', message: string }} ChildOutcomeResult
 */

/**
 * Finds the child outcome that a scenario's children gives one child call, and reads no disk.
 * For a children object, the longest key that the call's target ends with decides, and the key '' decides
 * every child call. A list gives the child call its element at the count of earlier child calls that the key
 * decided. A function, as children or as a key's value, is called with copies of the child call and of the
 * earlier child calls, and what it returns is the child outcome.
 * Throws what a children function throws.
 * @param {Children | undefined} children
 * @param {PendingChildCall} childCall
 * @param {TraceChildCall[]} earlierChildCalls In call order, as the trace records them, so a child call made
 *   after the script settled may have no `outcome` key.
 * @returns {ChildOutcomeResult} A `returned` outcome holds a JSON copy of the value.
 */
export function findChildOutcome(children, childCall, earlierChildCalls) {
  const childName = formatChildCallName(childCall);
  const { value, source, unansweredMessage } = pickScriptedValue(children, childCall, earlierChildCalls, childName, {
    scenarioKey: 'children',
    valueNoun: 'child outcome',
    earlierAnsweredText: 'earlier child calls',
    findKey: (keys, answered) => findDecidingTargetKey(keys, readTarget(answered)),
    noKeyMessage: `No key of children matches ${childName}. Add a key that the target ends with, or the key ''`,
  });

  if (unansweredMessage !== null) return { kind: 'stopped', reason: 'child-unanswered', message: unansweredMessage };
  if (value === undefined) return { kind: 'stopped', reason: 'child-unanswered', message: `${capitalize(source)} gives undefined to ${childName}. Give it ${OUTCOME_FORM}` };
  return checkChildOutcome(value, `${capitalize(source)} gives ${childName}`);
}

/**
 * @param {string[]} keys
 * @param {string} target
 * @returns {string | null} The longest key that the target ends with, or null when none does.
 */
export function findDecidingTargetKey(keys, target) {
  let decidingKey = null;

  // A literal text match on the name or the scriptPath as the script wrote it, with no platform's path rules.
  for (const key of keys) {
    if (target.endsWith(key) && (decidingKey === null || key.length > decidingKey.length)) decidingKey = key;
  }
  return decidingKey;
}

/**
 * @param {PendingChildCall} childCall
 * @returns {string} The name, or the `scriptPath` as the script gave it.
 */
function readTarget(childCall) {
  return /** @type {string} */ (childCall.name ?? childCall.scriptPath);
}

/**
 * @param {unknown} value Not undefined.
 * @param {string} givesText The start of a message, such as `Key "gather-docs" of children gives child call 0 (name "gather-docs")`.
 * @returns {ChildOutcomeResult}
 */
function checkChildOutcome(value, givesText) {
  const keys = isRecord(value) ? Object.keys(value) : null;
  let nonJson = null;
  let throwsProblem = null;

  if (keys === null) return stopWrongType(`${givesText} ${describeValue(value)}, and a child outcome is ${OUTCOME_FORM}. Give it one of the two`);
  if (keys.length !== 1 || (keys[0] !== 'returns' && keys[0] !== 'throws')) {
    return stopWrongType(`${givesText} ${describeRecordKeys(keys)}, and a child outcome is ${OUTCOME_FORM}. Give it one of the two`);
  }
  if (keys[0] === 'throws') {
    throwsProblem = findThrowsProblem(value.throws);
    if (throwsProblem !== null) return stopWrongType(`${givesText} throws as ${throwsProblem}, and throws takes ${THROWS_FORM}. Give it such an object`);
    return { kind: 'answered', outcome: { kind: 'threw', name: value.throws.name ?? DEFAULT_ERROR_NAME, message: value.throws.message } };
  }
  if (value.returns === undefined) return { kind: 'answered', outcome: { kind: 'returned' } };
  try {
    nonJson = findNonJsonValue(value.returns);
  } catch (error) {
    if (!isStackOverflowError(error)) throw error;
    return stopTooDeep(givesText);
  }
  if (nonJson !== null) {
    const place = nonJson.path === '' ? `that is ${nonJson.kind}` : `that holds ${nonJson.kind} at ${nonJson.path}`;
    return { kind: 'stopped', reason: 'child-not-json', message: `${givesText} returns ${place}, which JSON cannot carry. Give it JSON values only` };
  }
  if (isNestedTooDeep(value.returns)) return stopTooDeep(givesText);
  return { kind: 'answered', outcome: { kind: 'returned', value: JSON.parse(JSON.stringify(value.returns)) } };
}

/**
 * @param {unknown} throwsValue
 * @returns {string | null} What is wrong with the value of `throws`, such as `an object whose message is a number`, or null.
 */
function findThrowsProblem(throwsValue) {
  if (!isRecord(throwsValue)) return describeValue(throwsValue);

  const unknownKeys = Object.keys(throwsValue).filter((key) => !THROWS_KEYS.has(key));
  const { name, message } = throwsValue;

  if (unknownKeys.length > 0) return describeRecordKeys(unknownKeys);
  if (typeof message !== 'string') return message === undefined ? 'an object with no message' : `an object whose message is ${describeValue(message)}`;
  if (name !== undefined && (typeof name !== 'string' || name === '')) return `an object whose name is ${describeValue(name)}`;
  return null;
}

/**
 * @param {string} message
 * @returns {ChildOutcomeResult}
 */
function stopWrongType(message) {
  return { kind: 'stopped', reason: 'child-wrong-type', message };
}

/**
 * @param {string} givesText
 * @returns {ChildOutcomeResult}
 */
function stopTooDeep(givesText) {
  return { kind: 'stopped', reason: 'child-not-json', message: `${givesText} returns that nests ${NESTING_LIMIT_TEXT}. Nest it less deep` };
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>} True for a plain object.
 */
function isRecord(value) {
  return isObject(value) && isPlainObject(value);
}

/**
 * @param {string[]} keys The own keys of a plain object.
 * @returns {string} Such as `an object with no key` or `an object with the keys returns, throws`.
 */
function describeRecordKeys(keys) {
  if (keys.length === 0) return 'an object with no key';
  return `an object with the ${keys.length === 1 ? 'key' : 'keys'} ${keys.map((key) => quoteText(key)).join(', ')}`;
}

/**
 * @param {unknown} value
 * @returns {string} Such as `null`, `an empty string` or `a number`.
 */
function describeValue(value) {
  if (value === null || value === undefined) return String(value);
  if (value === '') return 'an empty string';
  return describeKind(value);
}

/**
 * @param {Pick<PendingChildCall, 'index' | 'name' | 'scriptPath'>} childCall
 * @returns {string} Such as `child call 0 (name "gather-docs")` or `child call 1 (scriptPath "./child.js")`.
 */
export function formatChildCallName(childCall) {
  const targetText = childCall.name !== null ? `name ${quoteText(childCall.name)}` : `scriptPath ${quoteText(/** @type {string} */ (childCall.scriptPath))}`;

  return `child call ${childCall.index} (${targetText})`;
}
