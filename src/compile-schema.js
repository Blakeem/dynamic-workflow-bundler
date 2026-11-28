import Ajv from 'ajv';
import { isObject } from './is-object.js';
import { isStackOverflowError } from './is-stack-overflow-error.js';

// With these options the validator gives the outcome that Claude Code 2.1.332 gave for each schema and each
// return of tests/fixtures/runtime/schema-probe.measured.json. `logger: false` keeps its strict mode warnings off stderr.
const VALIDATOR_OPTIONS = Object.freeze({ validateFormats: false, logger: false });
// The runtime's text leaves out the validator's own start of a schema that breaks the JSON Schema meta-schema.
const INVALID_SCHEMA_START = 'schema is invalid: ';
// The runtime's text for a compile that runs out of stack, measured on Claude Code 2.1.332. Its JavaScript
// engine ends the text with a full stop, and Node ends it with none.
export const COMPILE_OUT_OF_STACK_REFUSAL = 'Maximum call stack size exceeded.';
// The API refuses the request of an agent whose schema holds one of these at its root, as measured on Claude Code 2.1.332.
const API_REFUSED_ROOT_KEYWORDS = Object.freeze(['anyOf', 'oneOf', 'allOf']);

// The path that Claude Code 2.1.332 names in its answer to an output whose error lies in the value itself.
export const ROOT_PATH = 'root';

// A stack overflow of the check does not tell a loop of `$ref` apart from a deep value, so the text names both.
export const CHECK_OUT_OF_STACK_CAUSE = 'the check of it against the schema runs out of stack, as for a schema whose $ref leads back to itself with no key between or an object nested too deep';
/** What findProblemWithinStack() gives for a check that runs past the stack of the running Node. */
export const CHECK_OUT_OF_STACK = Symbol('check out of stack');

/**
 * @typedef {object} SchemaProblem The first rule of a schema that a value breaks, as the runtime of Claude
 *   Code 2.1.332 answers a rejected output with `Output does not match required schema: <path>: <message>`.
 * @property {string} path `root` for the value itself, or a JSON pointer below it, such as `/o/k`.
 * @property {string} message Such as `must be string`.
 */

/**
 * @typedef {object} CompiledSchema
 * @property {string | null} refusal Why the runtime refuses the schema, as the text after
 *   `agent({schema}) received an invalid JSON Schema: `, or null for a schema it takes.
 * @property {boolean} isApiRefused True for a schema that holds `anyOf`, `oneOf` or `allOf` as an own key of
 *   its root, whatever its value. On Claude Code 2.1.332 agent() takes such a schema, the API refuses the
 *   request of its agent, and agent() returns null.
 * @property {((value: unknown) => SchemaProblem | null) | null} findProblem Null for a refused schema. Gives
 *   null for a JSON value that passes the schema, and for every value under a schema with a truthy `$async`.
 *   Throws a RangeError when the check runs past the stack of the running Node, such as for a schema whose
 *   `$ref` leads back to itself with no key between or a value nested too deep.
 */

/** The compile of a schema the runtime takes whose returns the simulator does not check. */
export const UNCHECKED_SCHEMA = Object.freeze({ refusal: null, isApiRefused: false, findProblem: () => null });

/**
 * Compiles a schema as the runtime of Claude Code 2.1.332 compiles the schema of an agent() call, and prints
 * nothing. Each call compiles with its own validator, so the `$id` of one schema never meets another's.
 * Not measured: the runtime takes a second schema object with an `$id` that an earlier call's schema has.
 * A compile that runs out of stack gives the runtime's refusal, as measured for a schema whose `$ref` leads
 * back to itself with no key between under `properties` or `definitions`. Not measured: the depth at which a
 * schema nested deep or a call from deep recursion runs the compile out of stack on the runtime.
 * @param {unknown} schema A JSON value.
 * @returns {CompiledSchema}
 * @throws {RangeError} For a RangeError of the compile that is no stack overflow.
 */
export function compileSchema(schema) {
  const validator = new Ajv(VALIDATOR_OPTIONS);
  const isApiRefused = hasApiRefusedRootKeyword(schema);
  let validate = null;

  try {
    validate = validator.compile(schema);
  } catch (error) {
    if (isStackOverflowError(error)) return createOutOfStackCompile(schema);
    // The validator's errors for a schema are Error, MissingRefError and, for a bad pattern, SyntaxError.
    if (error instanceof RangeError) throw error;
    return { refusal: readRefusal(error.message), isApiRefused, findProblem: null };
  }
  // The validator of a schema with a truthy `$async` gives a promise, and Ajv sets its `$async` to true.
  // Not measured: how the runtime checks an output against it.
  if (validate.$async === true) return { ...UNCHECKED_SCHEMA, isApiRefused };
  return { refusal: null, isApiRefused, findProblem: (value) => (validate(value) ? null : convertError(validate.errors[0])) };
}

/**
 * @param {unknown} schema A schema whose compile, or whose JSON copy, runs out of stack.
 * @returns {CompiledSchema} The runtime's refusal of a compile that runs out of stack.
 */
export function createOutOfStackCompile(schema) {
  return { refusal: COMPILE_OUT_OF_STACK_REFUSAL, isApiRefused: hasApiRefusedRootKeyword(schema), findProblem: null };
}

/**
 * @param {unknown} schema
 * @returns {boolean}
 */
function hasApiRefusedRootKeyword(schema) {
  return isObject(schema) && API_REFUSED_ROOT_KEYWORDS.some((keyword) => Object.hasOwn(schema, keyword));
}

/**
 * A check that runs past the stack cannot tell whether the value passes, so it gives a mark and no problem.
 * @param {CompiledSchema} compiled The compile of a schema the runtime takes.
 * @param {unknown} value A JSON value.
 * @returns {SchemaProblem | null | typeof CHECK_OUT_OF_STACK} As findProblem gives, or CHECK_OUT_OF_STACK for a
 *   check that runs past the stack of the running Node.
 */
export function findProblemWithinStack(compiled, value) {
  try {
    return compiled.findProblem(value);
  } catch (error) {
    if (!isStackOverflowError(error)) throw error;
    return CHECK_OUT_OF_STACK;
  }
}

/**
 * Claude Code 2.1.332 adds the forbidden key to the validator's message for `additionalProperties`.
 * @param {import('ajv').ErrorObject} error The first error the validator reports.
 * @returns {SchemaProblem}
 */
function convertError(error) {
  const path = error.instancePath === '' ? ROOT_PATH : error.instancePath;

  if (error.keyword === 'additionalProperties') return { path, message: `${error.message} ('${error.params.additionalProperty}' is not allowed)` };
  return { path, message: error.message };
}

/**
 * @param {string} message The message of the error the validator threw.
 * @returns {string}
 */
function readRefusal(message) {
  return message.startsWith(INVALID_SCHEMA_START) ? message.slice(INVALID_SCHEMA_START.length) : message;
}
