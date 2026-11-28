import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import Ajv from 'ajv';
import { CHECK_OUT_OF_STACK, COMPILE_OUT_OF_STACK_REFUSAL, compileSchema, createOutOfStackCompile, findProblemWithinStack } from '../src/compile-schema.js';

const CHILD_TIME_LIMIT_MS = 30000;
// On Node.js 24.22.1 the validator ran out of stack at 300 levels, and JSON.stringify kept going past 2,000.
const DEEP_SCHEMA_DEPTH = 1000;

describe('compileSchema', () => {
  it('takes a schema the runtime takes, with no refusal', () => {
    const compiled = compileSchema({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] });

    assert.equal(compiled.refusal, null);
    assert.equal(compiled.findProblem({ a: 'x' }), null);
  });

  it("refuses a schema that breaks the meta-schema, with the validator's text after its leading words", () => {
    assert.deepEqual(compileSchema({ type: 'object', required: 'a' }), { refusal: 'data/required must be array', isApiRefused: false, findProblem: null });
  });

  it("refuses a schema with an unknown keyword, with the validator's entire text", () => {
    assert.deepEqual(compileSchema({ type: 'object', fooBar: 1 }), { refusal: 'strict mode: unknown keyword: "fooBar"', isApiRefused: false, findProblem: null });
  });

  it('marks a schema that holds anyOf, oneOf or allOf as an own key of its root, whatever its value', () => {
    for (const keyword of ['anyOf', 'oneOf', 'allOf']) {
      assert.equal(compileSchema({ type: 'object', [keyword]: [{ required: ['a'] }] }).isApiRefused, true);
      assert.equal(compileSchema({ type: 'object', $async: true, [keyword]: [{ required: ['a'] }] }).isApiRefused, true);
      assert.equal(compileSchema({ type: 'object', [keyword]: 1 }).isApiRefused, true);
    }
    for (const schema of [{ type: 'object', not: { required: ['z'] } }, { type: 'object', properties: { a: { anyOf: [{ type: 'string' }] } } }, true]) {
      assert.equal(compileSchema(schema).isApiRefused, false);
    }
  });

  it('finds no problem in a value that passes the schema, and else the path and the message of its first error', () => {
    const { findProblem } = compileSchema({ type: 'object', properties: { o: { type: 'object', properties: { k: { type: 'string' } } } }, required: ['o'] });

    assert.equal(findProblem({ o: { k: 'x' }, extra: 1 }), null);
    assert.deepEqual(findProblem({}), { path: 'root', message: "must have required property 'o'" });
    assert.deepEqual(findProblem({ o: { k: 1 } }), { path: '/o/k', message: 'must be string' });
  });

  it('names the key that additionalProperties false forbids, as the runtime does', () => {
    const { findProblem } = compileSchema({ type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false });

    assert.deepEqual(findProblem({ a: 'x', extra: 1 }), { path: 'root', message: "must NOT have additional properties ('extra' is not allowed)" });
  });

  it('rejects an unlisted key whose value breaks the schema of additionalProperties', () => {
    const { findProblem } = compileSchema({ type: 'object', properties: { a: { type: 'object', additionalProperties: { type: 'string' } } } });

    assert.equal(findProblem({ a: { z: 'x' } }), null);
    assert.deepEqual(findProblem({ a: { z: 1 } }), { path: '/a/z', message: 'must be string' });
  });

  for (const asyncValue of [true, 1, 'yes']) {
    it(`takes a schema with $async ${JSON.stringify(asyncValue)} and finds no problem in a value that breaks it`, () => {
      const compiled = compileSchema({ type: 'object', $async: asyncValue, required: ['a'] });

      assert.equal(compiled.refusal, null);
      assert.equal(compiled.findProblem({ b: 1 }), null);
    });
  }

  it('checks a value under a schema with $async false', () => {
    const { findProblem } = compileSchema({ type: 'object', $async: false, required: ['a'] });

    assert.deepEqual(findProblem({ b: 1 }), { path: 'root', message: "must have required property 'a'" });
  });

  it('takes two schemas with one $id, compiled one after the other', () => {
    const schema = { type: 'object', $id: 'https://example.com/one.schema.json' };

    assert.equal(compileSchema(schema).refusal, null);
    assert.equal(compileSchema({ ...schema, properties: { a: { type: 'string' } } }).refusal, null);
  });

  it("refuses a schema whose compile runs out of stack with the runtime's text, a $ref loop and a deep schema included", () => {
    const refusal = { refusal: COMPILE_OUT_OF_STACK_REFUSAL, isApiRefused: false, findProblem: null };
    let deepSchema = { type: 'object' };

    for (let depth = 0; depth < DEEP_SCHEMA_DEPTH; depth += 1) deepSchema = { type: 'object', properties: { a: deepSchema } };
    assert.equal(COMPILE_OUT_OF_STACK_REFUSAL, 'Maximum call stack size exceeded.');
    assert.deepEqual(compileSchema({ type: 'object', properties: { a: { $ref: '#/properties/a' } }, required: ['a'] }), refusal);
    assert.deepEqual(compileSchema({ type: 'object', definitions: { x: { $ref: '#/definitions/y' }, y: { $ref: '#/definitions/x' } }, properties: { a: { $ref: '#/definitions/x' } } }), refusal);
    assert.deepEqual(compileSchema(deepSchema), refusal);
  });

  it('gives the refusal of a compile that runs out of stack for a schema whose JSON copy runs out of stack, with its root keyword marked', () => {
    assert.deepEqual(createOutOfStackCompile({ type: 'object' }), { refusal: COMPILE_OUT_OF_STACK_REFUSAL, isApiRefused: false, findProblem: null });
    assert.deepEqual(createOutOfStackCompile({ type: 'object', anyOf: [{ $ref: '#' }] }), { refusal: COMPILE_OUT_OF_STACK_REFUSAL, isApiRefused: true, findProblem: null });
  });

  it('throws a RangeError of the compile that is no stack overflow', (t) => {
    t.mock.method(Ajv.prototype, 'compile', () => {
      throw new RangeError('Invalid string length');
    });

    assert.throws(() => compileSchema({ type: 'object' }), { name: 'RangeError', message: 'Invalid string length' });
  });

  it('prints nothing for a schema that the validator warns about', () => {
    const moduleUrl = new URL('../src/compile-schema.js', import.meta.url).href;
    const code = `import { compileSchema } from ${JSON.stringify(moduleUrl)};\ncompileSchema({ type: 'object', properties: { n: { minimum: 1 } } });`;
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: CHILD_TIME_LIMIT_MS });

    assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: '', stderr: '' });
  });
});

describe('findProblemWithinStack', () => {
  it('gives the problem of the check, or null for a value that passes', () => {
    const compiled = compileSchema({ type: 'object', required: ['a'] });

    assert.equal(findProblemWithinStack(compiled, { a: 1 }), null);
    assert.deepEqual(findProblemWithinStack(compiled, {}), { path: 'root', message: "must have required property 'a'" });
  });

  it('gives CHECK_OUT_OF_STACK for a check that runs out of stack, and throws any other error of the check', () => {
    const failing = { refusal: null, isApiRefused: false, findProblem: () => { throw new RangeError('Invalid array length'); } };

    assert.equal(findProblemWithinStack(compileSchema({ type: 'object', anyOf: [{ $ref: '#' }] }), {}), CHECK_OUT_OF_STACK);
    assert.throws(() => findProblemWithinStack(failing, {}), { name: 'RangeError', message: 'Invalid array length' });
  });
});
