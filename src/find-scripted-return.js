import { capitalize } from './capitalize.js';
import { CHECK_OUT_OF_STACK, CHECK_OUT_OF_STACK_CAUSE, findProblemWithinStack } from './compile-schema.js';
import { API_REFUSED_CONSEQUENCE } from './contract.js';
import { describeKind, findNonJsonValue, isPlainObject } from './find-non-json-value.js';
import { FIXES } from './finding.js';
import { quoteText } from './format-hidden-characters.js';
import { isObject } from './is-object.js';
import { isStackOverflowError } from './is-stack-overflow-error.js';
import { isNestedTooDeep, NESTING_LIMIT_TEXT } from './nesting-limit.js';
import { pickScriptedValue } from './pick-scripted-value.js';

/** @typedef {import('./simulate.js').Respond} Respond */
/** @typedef {import('./simulate.js').ScriptedReturn} ScriptedReturn */
/** @typedef {import('./simulate.js').TraceCall} TraceCall */
/** @typedef {Omit<TraceCall, 'returned'>} PendingCall A call that has no scripted return yet. */
/** @typedef {import('./compile-schema.js').CompiledSchema} CompiledSchema */

/**
 * @typedef {{ kind: 'answered', returned: ScriptedReturn }
 *   | { kind: 'stopped', reason: 'unanswered' | 'wrong-type' | 'not-json' | 'api-refuses-schema' | 'breaks-schema' | 'check-out-of-stack', message: string }} ScriptedReturnResult
 */

/**
 * Finds the scripted return that a scenario's respond gives one agent() call, and reads no disk.
 * For a respond object, the longest key that the call's label starts with decides, and the key '' decides
 * every call, a call with no label included. A list gives the call its element at the count of earlier
 * calls that the key decided. A function, as respond or as a key's value, is called with copies of the
 * call and of the earlier calls, and what it returns is the scripted return.
 * Throws what a respond function throws.
 * @param {Respond | undefined} respond
 * @param {PendingCall} call
 * @param {TraceCall[]} earlierCalls In call order, as the trace records them, so a call made after the
 *   script settled may have no `returned` key.
 * @param {CompiledSchema | null} schema The compiled schema of a call with a schema, one the runtime takes, or
 *   null for a call with no schema.
 * @returns {ScriptedReturnResult} `returned` is a JSON copy of the scripted return.
 */
export function findScriptedReturn(respond, call, earlierCalls, schema) {
  const callName = formatCallName(call);
  const expected = schema !== null ? 'a plain object or null' : 'a string or null';
  const { value, source, unansweredMessage } = pickScriptedValue(respond, call, earlierCalls, callName, {
    scenarioKey: 'respond',
    valueNoun: 'scripted return',
    earlierAnsweredText: 'earlier calls',
    findKey: (keys, answered) => findDecidingKey(keys, answered.label),
    noKeyMessage: formatNoKeyMessage(callName, call.label),
  });

  if (unansweredMessage !== null) return { kind: 'stopped', reason: 'unanswered', message: unansweredMessage };
  if (value === undefined) return { kind: 'stopped', reason: 'unanswered', message: `${capitalize(source)} gives undefined to ${callName}. Give it ${expected}` };
  return checkScriptedReturn(value, schema, `${capitalize(source)} gives ${callName}`, expected);
}

/**
 * @param {string[]} keys
 * @param {string | null} label
 * @returns {string | null} The longest key that the label starts with, or null when none does.
 */
export function findDecidingKey(keys, label) {
  let decidingKey = null;

  for (const key of keys) {
    const isMatch = key === '' || (label !== null && label.startsWith(key));

    if (isMatch && (decidingKey === null || key.length > decidingKey.length)) decidingKey = key;
  }
  return decidingKey;
}

/**
 * @param {unknown} value Not undefined.
 * @param {CompiledSchema | null} schema Null for a call with no schema, else one the runtime takes.
 * @param {string} givesText The start of a message, such as `Key "review" of respond gives call 2 (no label)`.
 * @param {string} expected The values the call takes, as a message names them.
 * @returns {ScriptedReturnResult}
 */
function checkScriptedReturn(value, schema, givesText, expected) {
  const isRecord = isObject(value) && isPlainObject(value);
  let nonJson = null;
  let returned = null;
  let problem = null;

  if (value === null) return { kind: 'answered', returned: null };
  if (schema === null && typeof value === 'string') return { kind: 'answered', returned: value };
  if (schema === null || !isRecord) {
    const message = `${givesText} ${describeKind(value)}, and a call with ${schema !== null ? 'a schema' : 'no schema'} takes ${expected}. Give it ${expected}`;
    return { kind: 'stopped', reason: 'wrong-type', message };
  }

  try {
    nonJson = findNonJsonValue(value);
  } catch (error) {
    if (!isStackOverflowError(error)) throw error;
    return stopTooDeep(givesText);
  }
  if (nonJson !== null) {
    const message = `${givesText} an object that holds ${nonJson.kind} at ${nonJson.path}, which JSON cannot carry. Give it JSON values only`;
    return { kind: 'stopped', reason: 'not-json', message };
  }
  if (isNestedTooDeep(value)) return stopTooDeep(givesText);
  if (schema.isApiRefused) {
    const message = `${givesText} an object, and the API refuses a schema that holds anyOf, oneOf or allOf at its root, ${API_REFUSED_CONSEQUENCE}. ${FIXES['schema-api-refused']}, or give the call null`;
    return { kind: 'stopped', reason: 'api-refuses-schema', message };
  }
  returned = JSON.parse(JSON.stringify(value));
  problem = findProblemWithinStack(schema, returned);
  if (problem === CHECK_OUT_OF_STACK) {
    const message = `${givesText} an object, and ${CHECK_OUT_OF_STACK_CAUSE}. Change the schema or nest the object less deep`;
    return { kind: 'stopped', reason: 'check-out-of-stack', message };
  }
  if (problem !== null) {
    const message = `${givesText} an object that breaks the schema of the call at ${problem.path}: ${problem.message}. Give it an object that passes the schema`;
    return { kind: 'stopped', reason: 'breaks-schema', message };
  }
  return { kind: 'answered', returned };
}

/**
 * @param {string} givesText
 * @returns {ScriptedReturnResult}
 */
function stopTooDeep(givesText) {
  return { kind: 'stopped', reason: 'not-json', message: `${givesText} an object that nests ${NESTING_LIMIT_TEXT}. Nest it less deep` };
}

/**
 * @param {string} callName
 * @param {string | null} label
 * @returns {string}
 */
function formatNoKeyMessage(callName, label) {
  if (label === null) return `No key of respond matches ${callName}. Add the key '', which matches a call with no label`;
  return `No key of respond matches ${callName}. Add a key that the label starts with, or the key ''`;
}

/**
 * @param {PendingCall} call
 * @returns {string} Such as `call 2 (label "review")` or `call 0 (no label)`.
 */
export function formatCallName(call) {
  const labelText = call.label === null ? 'no label' : `label ${quoteText(call.label)}`;

  return `call ${call.index} (${labelText})`;
}
