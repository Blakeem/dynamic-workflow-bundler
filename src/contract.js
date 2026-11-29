/**
 * @typedef {object} ContractRule
 * @property {string} id
 * @property {string} measuredOn The Claude Code version the rule was measured on.
 */

/** The Claude Code version whose Workflow runtime the contract was measured on, with a set of probe scripts. */
export const CONTRACT_RUNTIME_VERSION = '2.1.332';

/** The cap on agent() calls over one workflow, which the Workflow tool of Claude Code 2.1.332 documents. What the runtime does with the next call is not measured. */
export const AGENT_CALL_LIMIT = 1000;

/**
 * @param {number} callIndex The index of a call among every call of the trace, from 0.
 * @returns {boolean} True for a call with AGENT_CALL_LIMIT or more calls before it.
 */
export function isPastCallLimit(callIndex) {
  return callIndex >= AGENT_CALL_LIMIT;
}

/** The API refuses the request of an agent whose schema holds one of these at its root, as measured on Claude Code 2.1.332. */
export const API_REFUSED_ROOT_KEYWORDS = Object.freeze(['anyOf', 'oneOf', 'allOf']);

/** What the API's refusal of a schema that holds one of API_REFUSED_ROOT_KEYWORDS at its root does on the runtime, as measured on Claude Code 2.1.332. */
export const API_REFUSED_CONSEQUENCE = 'so on the runtime the agent of the call fails and agent() returns null';

const RULE_IDS = [
  'script-too-large',
  'syntax-error',
  'source-too-deep',
  'meta-not-first',
  'meta-not-literal',
  'meta-name-invalid',
  'meta-description-invalid',
  'script-export',
  'script-import',
  'import-dynamic',
  'import-meta',
  'await-using',
  'runtime-reserved-name',
  'clock-unavailable',
  'random-unavailable',
  'eval-unavailable',
  'global-undefined',
  'schema-api-refused',
];

/** @type {readonly Readonly<ContractRule>[]} The rules a workflow script must meet: the runtime's rules, schema-api-refused, the rule of the API on the schema of an agent() call, and source-too-deep, the depth limit of dwfb's own reader. */
export const CONTRACT_RULES = Object.freeze(RULE_IDS.map((id) => Object.freeze({ id, measuredOn: CONTRACT_RUNTIME_VERSION })));

/** @type {readonly string[]} Every own name that the runtime's global object holds when a script runs. */
export const RUNTIME_GLOBAL_NAMES = Object.freeze([
  'AggregateError',
  'Array',
  'ArrayBuffer',
  'AsyncDisposableStack',
  'BigInt',
  'BigInt64Array',
  'BigUint64Array',
  'Boolean',
  'DataView',
  'Date',
  'DisposableStack',
  'Error',
  'EvalError',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'Function',
  'Infinity',
  'Int16Array',
  'Int32Array',
  'Int8Array',
  'Intl',
  'Iterator',
  'JSON',
  'Map',
  'Math',
  'NaN',
  'Number',
  'Object',
  'Promise',
  'Proxy',
  'RangeError',
  'ReferenceError',
  'Reflect',
  'RegExp',
  'Set',
  'String',
  'SuppressedError',
  'Symbol',
  'SyntaxError',
  'Temporal',
  'TypeError',
  'URIError',
  'Uint16Array',
  'Uint32Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'WeakMap',
  'WeakSet',
  '__wRg$loop',
  '__wRg$resolve',
  'agent',
  'args',
  'budget',
  'clearTimeout',
  'console',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'escape',
  'eval',
  'globalThis',
  'isFinite',
  'isNaN',
  'log',
  'parallel',
  'parseFloat',
  'parseInt',
  'phase',
  'pipeline',
  'setTimeout',
  'then',
  'undefined',
  'unescape',
  'workflow',
]);

/** @type {readonly string[]} The names the runtime's global object inherits from Object.prototype, which a script reads with no error, measured on Claude Code 2.1.332. */
export const RUNTIME_INHERITED_GLOBAL_NAMES = Object.freeze([
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  '__proto__',
  'constructor',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'toString',
  'valueOf',
]);
