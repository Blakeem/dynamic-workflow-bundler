import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { build } from 'dynamic-workflow-bundler';
import { nameSource } from '../src/join-modules.js';
import { formatScopeClosing, formatScopeOpening, readScope } from '../src/module-scope.js';
import { PARSE_OPTIONS } from '../src/parse-source.js';

const MODULES_FIXTURE = fileURLToPath(new URL('./fixtures/modules/', import.meta.url));
const SCOPE = `${formatScopeOpening('M', '')}const S = {};\n${formatScopeClosing('S')}`;

/**
 * @param {string} text A script whose first statement is the one to read.
 * @returns {{ name: string, exports: [string, string][] } | null} What readScope gives for the first statement.
 */
function readFirstScope(text) {
  const moduleScope = readScope(parse(text, PARSE_OPTIONS).body[0]);
  return moduleScope === null ? null : { name: moduleScope.name, exports: [...moduleScope.exports] };
}

describe('readScope', () => {
  it('reads the scope of every module of a built script, with each key and the name it holds', async () => {
    const result = await build({ entry: join(MODULES_FIXTURE, 'entry.js'), out: join(MODULES_FIXTURE, 'out.js'), write: false });
    const scopes = parse(result.script, PARSE_OPTIONS).body.map(readScope).filter((moduleScope) => moduleScope !== null);

    assert.equal(result.ok, true);
    assert.deepEqual(scopes.map(({ name, exports }) => ({ name, exports: [...exports] })), [
      { name: nameSource('lib/counter.js'), exports: [['counter', 'counter'], ['increment', 'increment']] },
      { name: nameSource('lib/greet.js'), exports: [['default', '__dwfb_default']] },
      { name: nameSource('lib/shapes.js'), exports: [['Square', 'Square'], ['corners', 'corners'], ['default', '__dwfb_default'], ['delayed', 'delayed'], ['tall', 'height'], ['width', 'width']] },
      { name: nameSource('lib/side-effect.js'), exports: [] },
      { name: nameSource('lib/reader.js'), exports: [['readCount', 'readCount']] },
      { name: nameSource('lib/prompt.mjs'), exports: [['prompt', 'prompt']] },
    ]);
  });

  it('reads the text that the two format functions write, with imported names and each key form', () => {
    const text = `${formatScopeOpening('M', 'const { a } = N; const all = N;')}const d = 1, e = 2;\n${formatScopeClosing('a, "b-c": d, ["__proto__"]: e')}`;
    const moduleScope = readScope(parse(text, PARSE_OPTIONS).body[0]);

    assert.equal(moduleScope.name, 'M');
    assert.deepEqual([...moduleScope.exports], [['a', 'a'], ['b-c', 'd'], ['__proto__', 'e']]);
    assert.deepEqual(moduleScope.statements.map((statement) => statement.type), ['VariableDeclaration', 'VariableDeclaration', 'VariableDeclaration', 'ReturnStatement']);
    assert.deepEqual(moduleScope.globalNames.map((node) => node.name), ['Object', 'Object', 'Symbol']);
  });

  it('reads a scope whose function holds a return inside a function of its own', () => {
    const text = SCOPE.replace('const S = {};', 'const S = {};\nconst f = () => { return 1; };');

    assert.deepEqual(readFirstScope(text), { name: 'M', exports: [['S', 'S']] });
  });

  it('gives null for each statement that differs from the form in one part', () => {
    const variants = [
      SCOPE.replace('const M', 'let M'),
      SCOPE.replace('const M', 'const N = 1, M'),
      SCOPE.replace('const M', 'const { M }'),
      `const M = ${SCOPE.slice(SCOPE.indexOf('Object.defineProperty('), SCOPE.lastIndexOf(');'))};\n`,
      SCOPE.replace('Object.freeze(', "Object['freeze']("),
      SCOPE.replace('Object.freeze(', 'Other.freeze('),
      SCOPE.replace('}));\n', '}), 1);\n'),
      SCOPE.replace('Object.defineProperty(', 'Object?.defineProperty('),
      SCOPE.replace('Symbol.toStringTag', "Symbol['toStringTag']"),
      SCOPE.replace("{ value: 'Module' }", "{ value: 'Other' }"),
      SCOPE.replace("{ value: 'Module' }", "{ value: 'Module', writable: true }"),
      SCOPE.replace("{ value: 'Module' }", "{ ['value']: 'Module' }"),
      SCOPE.replace('})()', '})(1)'),
      SCOPE.replace('})()', '})?.()'),
      SCOPE.replace('(() => {', '(function () {'),
      SCOPE.replace('(() => {', '(async () => {'),
      SCOPE.replace('(() => {', '((a) => {'),
      SCOPE.replace('return { __proto__: null, S };', 'return { __proto__: null, S };\nS;'),
      SCOPE.replace('const S = {};', 'const S = {};\nif (S) return {};'),
      SCOPE.replace('__proto__: null, ', ''),
      SCOPE.replace('__proto__: null', '__proto__: undefined'),
      SCOPE.replace('__proto__: null', '["__proto__"]: null'),
      SCOPE.replace('null, S', 'null, ...S'),
      SCOPE.replace('null, S', 'null, S() {}'),
      SCOPE.replace('null, S', 'null, get S() { return 1; }'),
      SCOPE.replace('null, S', 'null, S: {}'),
      SCOPE.replace('null, S', 'null, 1: S'),
      SCOPE.replace('null, S', 'null, [S]: S'),
    ];

    for (const variant of variants) {
      assert.notEqual(variant, SCOPE, variant);
      assert.equal(readFirstScope(variant), null, variant);
    }
  });

  it('gives null for a statement other than a const', () => {
    assert.equal(readFirstScope("agent('p');\n"), null);
  });
});
