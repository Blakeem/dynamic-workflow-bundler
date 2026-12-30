import assert from 'node:assert/strict';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { build } from 'dynamic-workflow-bundler';
import { checkContract, SCRIPT_BYTE_LIMIT } from '../src/check-contract.js';
import { findPosition } from '../src/source-position.js';
import { DEEP_REGEXP_LITERAL } from './support/deep-regexp-literal.js';
import { FIXTURES, MODULES_ENTRY } from './support/fixture-paths.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';

const META = "export const meta = { name: 'p', description: 'd' }\n";
const TREE_DEPTH = 20000;
const PARSER_DEPTH = 1200;
const REFUSED_SCHEMA = "{ type: 'object', anyOf: [{ required: ['a'] }] }";

after(removeTemporaryFolders);

// Rules that the case table cannot hold apart, each with one script that breaks it and one that passes it.
const RULE_CASES = [
  { rule: 'runtime-reserved-name', breaking: `${META}function f(__wRg$a) { return __wRg$a; }\n`, passing: `${META}__wRg$a: for (;;) break __wRg$a;\n` },
  { rule: 'runtime-reserved-name', breaking: `${META}return __wRg$loop;\n`, passing: `${META}return ({ __wRg$a: 1 }).__wRg$a;\n` },
  { rule: 'clock-unavailable', breaking: `${META}const now = Date.now;\n`, passing: `${META}return [new Date(0), new Date(undefined), Date.parse('2026-01-01'), Date.UTC(2026, 0)];\n` },
  { rule: 'clock-unavailable', breaking: `${META}return new Date;\n`, passing: `${META}const { now } = Date;\n` },
  { rule: 'clock-unavailable', breaking: `${META}return Date\`x\`;\n`, passing: `${META}return String.raw\`x\`;\n` },
  { rule: 'clock-unavailable', breaking: `${META}return Date[\`now\`]();\n`, passing: `${META}return Date[\`parse\`]('2026-01-01');\n` },
  { rule: 'random-unavailable', breaking: `${META}return Math['random']();\n`, passing: `${META}return Math.floor(1.5);\n` },
  { rule: 'random-unavailable', breaking: `${META}return Math[\`random\`]();\n`, passing: `${META}return Math[\`floor\`](1.5);\n` },
  { rule: 'eval-unavailable', breaking: `${META}return eval?.('1');\n`, passing: `${META}return (0, eval)('1');\n` },
  { rule: 'eval-unavailable', breaking: `${META}return new Function('return 1')();\n`, passing: `${META}return setTimeout('1', 0);\n` },
  { rule: 'eval-unavailable', breaking: `${META}return eval\`1\`;\n`, passing: `${META}return String.raw\`1\`;\n` },
  { rule: 'eval-unavailable', breaking: `${META}return Function\`return 1\`;\n`, passing: `${META}const Function = String.raw;\nreturn Function\`return 1\`;\n` },
  { rule: 'global-undefined', breaking: `${META}[undeclared] = [1];\n`, passing: `${META}globalThis['made'] = 1;\nreturn made;\n` },
  { rule: 'global-undefined', breaking: `${META}globalThis[\`made\${1}\`] = 1;\nreturn made1;\n`, passing: `${META}globalThis[\`made\`] = 1;\nreturn made;\n` },
  { rule: 'global-undefined', breaking: `${META}const v = made;\nglobalThis.made = 1;\nreturn v;\n`, passing: `${META}const f = () => made;\nglobalThis.made = 1;\nreturn f();\n` },
  { rule: 'global-undefined', breaking: `${META}class A { static x = made }\nglobalThis.made = 1;\n`, passing: `${META}class A { x = made }\nglobalThis.made = 1;\nreturn new A().x;\n` },
  { rule: 'global-undefined', breaking: `${META}const v = (() => made)();\nglobalThis.made = 1;\nreturn v;\n`, passing: `${META}globalThis.made = 1;\nconst v = (() => made)();\nreturn v;\n` },
  { rule: 'global-undefined', breaking: `${META}const v = new (function () { this.v = made; })();\nglobalThis.made = 1;\nreturn v;\n`, passing: `${META}try { new (() => made)(); } catch {}\nglobalThis.made = 1;\n` },
  { rule: 'global-undefined', breaking: `${META}const v = (function () { return made; }).call(null);\nglobalThis.made = 1;\nreturn v;\n`, passing: `${META}const f = (() => made).bind(null);\nglobalThis.made = 1;\nreturn f();\n` },
  { rule: 'global-undefined', breaking: `${META}const v = (() => made).apply(null, []);\nglobalThis.made = 1;\nreturn v;\n`, passing: `${META}const g = (function* () { yield made; })();\nglobalThis.made = 1;\nreturn g.next().value;\n` },
  { rule: 'global-undefined', breaking: `${META}const v = (() => made)\`\`;\nglobalThis.made = 1;\nreturn v;\n`, passing: `${META}const f = (() => () => made)();\nglobalThis.made = 1;\nreturn f();\n` },
  { rule: 'global-undefined', breaking: `${META}const v = (function () { return made; })();\nglobalThis.made = 1;\nreturn v;\n`, passing: `${META}const p = (async () => { await 0; return made; })();\nglobalThis.made = 1;\nreturn p;\n` },
  { rule: 'global-undefined', breaking: `${META}globalThis.made = made;\n`, passing: `${META}globalThis.made ??= 1;\nglobalThis.count++;\nreturn [made, count];\n` },
  { rule: 'global-undefined', breaking: `${META}globalThis.made &&= 1;\nreturn made;\n`, passing: `${META}globalThis.made ||= 1;\nglobalThis.total += 1;\nreturn [made, total];\n` },
  { rule: 'global-undefined', breaking: `${META}for (globalThis.made of [made]);\n`, passing: `${META}for (globalThis.item of [1]) item;\n[globalThis.made] = [1];\nreturn made;\n` },
  { rule: 'global-undefined', breaking: `${META}for (globalThis.made of []);\nreturn made;\n`, passing: `${META}for (globalThis.key in { a: 1 }) { key; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (globalThis.made in {});\nreturn made;\n`, passing: `${META}for (globalThis.made in {});\nglobalThis.made = 1;\nreturn made;\n` },
  { rule: 'global-undefined', breaking: `${META}const v = made;\nfor (let i = 0; i < 2; i += 1) globalThis.made = 1;\nreturn v;\n`, passing: `${META}for (let i = 0; i < 2; i += 1) { if (i > 0) made; globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (let v = made; v < 2; v += 1) globalThis.made = 1;\n`, passing: `${META}for (let i = 0; i < 2; i += 1) { if (i > 0) made; await (async () => { globalThis.made = 1; })(); }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const v of [made]) globalThis.made = v;\n`, passing: `${META}for (const i of [0, 1]) { if (i > 0) made; for (globalThis.made of [1]); }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const v in made) globalThis.made = v;\n`, passing: `${META}for (const { v = made } of [{ v: 0 }, {}]) globalThis.made = v;\n` },
  { rule: 'global-undefined', breaking: `${META}if (made) globalThis.made = 1;\n`, passing: `${META}let i = 0;\nwhile (i === 0 || made < 2) { i += 1; globalThis.made = i; }\ndo { if (i > 2) last; i += 1; } while ((globalThis.last = i) < 4);\nreturn last;\n` },
  { rule: 'global-undefined', breaking: `${META}for (let i = 0; i < 2; i += 1) made;\nglobalThis.made = 1;\n`, passing: `${META}for (let i = 0; i < 2; globalThis.made = i, i += 1) if (i > 0) made;\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { globalThis.count = count + 1; }\n`, passing: `${META}for (const x of [1, 2]) { globalThis.count = (typeof count === 'undefined' ? 0 : count) + 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { for (const y of [1]) if (y) { globalThis.count = count + 1; } }\n`, passing: `${META}for (const x of [1, 2]) { for (const y of x > 1 ? [1] : []) made; globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}while (made < 2) globalThis.made = 2;\n`, passing: `${META}let i = 0;\ndo { i += 1; if (i === 1) continue; made; } while ((globalThis.made = i) < 3);\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { try { globalThis.count = count + 1; } catch {} }\n`, passing: `${META}for (const x of [1, 2]) { try { if (x === 1) throw new Error('a'); made; } catch {} globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { (() => { return made; })(); globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { (() => { if (x === 1) return; made; })(); globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { made?.text; globalThis.made = {}; }\n`, passing: `${META}for (const x of [null, []]) { x?.concat(made); globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { switch (made) {} globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { switch (x) { case 2: made; } globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (let i = 0; i < 2; globalThis.count = count + 1) i += 1;\n`, passing: `${META}for (let i = 0; i < 2; i += made) globalThis.made = 1;\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { if (made) x; globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { skip: { if (x === 1) break skip; made; } globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1]) { for (globalThis.made of []); }\nreturn made;\n`, passing: `${META}let kept = null;\nfor (const x of [1, 2]) { kept ??= x === 1 ? 1 : made; globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1]) { for (globalThis.made in {}); made; }\n`, passing: `${META}globalThis.made = 0;\nfor (const x of [1, 2]) { made; globalThis.made = x; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { do { made; } while (x > 2); globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { do { if (x === 1) break; made; } while (x > 2); globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { try { made; } finally { globalThis.made = 1; } }\n`, passing: `${META}for (const x of [1, 2]) { try { if (x === 1) continue; made; } finally { globalThis.made = 1; } }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { (() => { made; if (x === 1) return; null; })(); globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { for (const y of [1, 2]) { if (x === 1) break; made; } globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { (() => { [1].map((v) => { return v; }); made; })(); globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { (() => { try { if (x === 1) return; } finally { null; } made; })(); globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { (() => { try { return; } finally { made; } })(); globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { try { if (x === 1) JSON.parse('{'); made; } finally { globalThis.made = 1; continue; } }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { try { const r = [1].map((v) => { return v; }); made; } finally { globalThis.made = 1; } }\n`, passing: `${META}for (const x of [1, 2]) { try { try { if (x === 1) JSON.parse('{'); made; } finally { globalThis.made = 1; } } catch {} }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { do { switch (x) { case 1: break; } made; } while (false); globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { inner: do { switch (x) { case 1: break inner; } made; } while (false); globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { do { made; for (const y of [1]) { if (y) continue; null; } null; } while (false); globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { outer: for (const y of [1]) { for (const z of [1]) { if (x === 1) continue outer; } made; } globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { do { if (x === 1) continue; } while (made > 1); globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { do { if (x === 1) break; } while (made > 1); globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { switch (x) { case made: break; } globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { switch (x) { case 1: break; case made: break; } globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { switch (x) { default: break; case made: } globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { switch (x) { case 1: case made: globalThis.made = 1; } }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { switch (x) { case 1: break; case made: globalThis.made = 1; } }\n`, passing: `${META}for (const x of [1, 2]) { switch (x) { case 1: globalThis.made = 1; break; default: made; } }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { for (const y of made) null; globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { for (const y of x === 1 ? [] : [1]) { made; } globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { while (true) { made; break; } globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { while (true) { if (x === 1) break; made; break; } globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}for (const x of [1, 2]) { for (;;) { made; break; } globalThis.made = 1; }\n`, passing: `${META}for (const x of [1, 2]) { for (let i = 0; i < x - 1; i += 1) made; globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}made;\nconst step = () => { globalThis.made = 1; };\nstep();\n`, passing: `${META}step();\nmade;\nfunction step() { globalThis.made = 1; }\n` },
  { rule: 'global-undefined', breaking: `${META}made;\nconst step = function step() { globalThis.made = 1; };\nstep();\n`, passing: `${META}for (const x of [1, 2]) { await step(); made; async function step() { globalThis.made = 1; } }\n` },
  { rule: 'global-undefined', breaking: `${META}made;\nclass A { static step() { globalThis.made = 1; } }\nA.step();\n`, passing: `${META}(() => { step(); made; function step() { [1].forEach(() => { globalThis.made = 1; }); } })();\n` },
  { rule: 'global-undefined', breaking: `${META}step();\nmade;\nfunction step() { globalThis.made &&= 1; }\n`, passing: `${META}step();\nmade;\nfunction step() { for (globalThis.made of [1]); }\n` },
  { rule: 'global-undefined', breaking: `${META}for (undeclared of []);\n`, passing: `${META}return typeof (undeclared);\n` },
  { rule: 'global-undefined', breaking: `${META}const f = () => arguments;\n`, passing: `${META}const f = function () { return () => arguments; };\n` },
  { rule: 'meta-not-literal', breaking: "export const meta = { name: 'p', description: 'd', a: [...[]] };\n", passing: "export const meta = { name: 'p', description: 'd', a: [-1, /x/, 1n, null, true, `t`] };\n" },
  { rule: 'meta-name-invalid', breaking: "export const meta = { name: 'p', name: '', description: 'd' };\n", passing: "export const meta = { name: '', name: 'p', description: 'd' };\n" },
  { rule: 'meta-description-invalid', breaking: "export const meta = { name: 'p', description: `` };\n", passing: "export const meta = { name: 'p', 'description': ' ' };\n" },
  { rule: 'script-export', breaking: `${META}const a = 1;\nexport { a };\n`, passing: `${META}const a = 1;\n` },
];

/**
 * @param {number} byteCount
 * @returns {string} A script of this many bytes that breaks no rule.
 */
function fillText(byteCount) {
  return `${META}//${'a'.repeat(byteCount - META.length - 3)}\n`;
}

/**
 * @param {string} text
 * @returns {string[]} Each finding as `<rule> <line>:<column>`.
 */
function listFindings(text) {
  return checkContract(text, 'script.js').map((finding) => `${finding.rule} ${finding.line}:${finding.column}`);
}

/**
 * @param {string} text
 * @returns {string[]} The rule ids of the findings.
 */
function listRules(text) {
  return checkContract(text, 'script.js').map((finding) => finding.rule);
}

/**
 * @param {string} text
 * @param {string} code
 * @returns {string} The line and column where the first copy of `code` starts in `text`.
 */
function locate(text, code) {
  const { line, column } = findPosition(text, text.indexOf(code));
  return `${line}:${column}`;
}

describe('checkContract', () => {
  for (const { rule, breaking, passing } of RULE_CASES) {
    it(`reports ${rule} for ${JSON.stringify(breaking)} and not for ${JSON.stringify(passing)}`, () => {
      assert.ok(listRules(breaking).includes(rule));
      assert.ok(!listRules(passing).includes(rule));
    });
  }

  it('reports script-too-large past 524,288 bytes of UTF-8, at line 1, column 1, and still runs the other rules', () => {
    const multiByteText = `${META}// ${'é'.repeat(SCRIPT_BYTE_LIMIT / 2)}\nreturn Date.now();\n`;

    assert.equal(Buffer.byteLength(fillText(SCRIPT_BYTE_LIMIT)), SCRIPT_BYTE_LIMIT);
    assert.deepEqual(listFindings(fillText(SCRIPT_BYTE_LIMIT)), []);
    assert.deepEqual(listFindings(fillText(SCRIPT_BYTE_LIMIT + 1)), ['script-too-large 1:1']);
    assert.ok(multiByteText.length < SCRIPT_BYTE_LIMIT);
    assert.deepEqual(listRules(multiByteText), ['script-too-large', 'clock-unavailable']);
    assert.equal(checkContract(multiByteText, 'script.js')[0].message, `The script is ${Buffer.byteLength(multiByteText)} bytes, which is more than the 524288 bytes the runtime reads`);
  });

  it('measures script-too-large on the byte count it is given in place of the text', () => {
    assert.deepEqual(listRules(`${META}return 1;\n`), []);
    assert.deepEqual(checkContract(`${META}return 1;\n`, 'script.js', SCRIPT_BYTE_LIMIT + 1).map((finding) => `${finding.rule} ${finding.message}`), [
      'script-too-large The script is 524289 bytes, which is more than the 524288 bytes the runtime reads',
    ]);
    assert.deepEqual(checkContract(fillText(SCRIPT_BYTE_LIMIT + 1), 'script.js', SCRIPT_BYTE_LIMIT), []);
  });

  it('reports source-too-deep alone for a script nested past the parser or past the tree walks', () => {
    const parserDeepText = `${META}require(1);\nconst v = ${'{ a: '.repeat(PARSER_DEPTH)}1${' }'.repeat(PARSER_DEPTH)};\n`;
    const treeDeepText = `${META}require(1);\nconst v = typeof a${'.b'.repeat(TREE_DEPTH)};\n`;

    assert.deepEqual(checkContract(parserDeepText, 'script.js').map((finding) => `${finding.rule} ${finding.line}:${finding.column} ${finding.message}`), [
      'source-too-deep 1:1 The script nests code deeper than the parser can read',
    ]);
    assert.deepEqual(checkContract(treeDeepText, 'script.js').map((finding) => `${finding.rule} ${finding.line}:${finding.column} ${finding.message}`), [
      'source-too-deep 3:18 The script nests code deeper than dwfb can read',
    ]);
  });

  it('places source-too-deep from the parser where its stack ended when the caller asks for that place', () => {
    const parserDeepText = `${META}require(1);\nconst v = ${'{ a: '.repeat(PARSER_DEPTH)}1${' }'.repeat(PARSER_DEPTH)};\n`;
    const findings = checkContract(parserDeepText, 'script.js', Buffer.byteLength(parserDeepText, 'utf8'), true);

    assert.deepEqual(findings.map((finding) => `${finding.rule} ${finding.line} ${finding.message}`), ['source-too-deep 3 The script nests code deeper than the parser can read']);
    assert.ok(findings[0].column > 'const v = '.length, `column ${findings[0].column} lies inside the nested code`);
  });

  it('reports source-too-deep at 1:1 for a script whose first token nests past the parser', () => {
    assert.deepEqual(checkContract(`${DEEP_REGEXP_LITERAL};\n`, 'script.js').map((finding) => `${finding.rule} ${finding.line}:${finding.column} ${finding.message}`), [
      'source-too-deep 1:1 The script nests code deeper than the parser can read',
    ]);
  });

  it('reports syntax-error alone with the parser\'s reason', () => {
    assert.deepEqual(checkContract(`${META}require(1);\nconst = 1;\n`, 'script.js').map((finding) => `${finding.rule} ${finding.line}:${finding.column} ${finding.message}`), [
      'syntax-error 3:7 Unexpected token',
    ]);
  });

  it('reports no clock, random or eval finding for a script that declares its own Date, Math or Function', () => {
    const ownGlobals = [
      'const Date = { now: () => 0 };\nDate.now();\nnew Date();\nDate();\n',
      'const Math = { random: () => 0 };\nMath.random();\n',
      'function run(Function) { return [Function(), new Function()]; }\n',
      '{ const Date = { now: () => 0 }; Date.now(); }\n',
    ];

    for (const body of ownGlobals) assert.deepEqual(listRules(`${META}${body}`), [], body);
  });

  it('gives a script that binds its own eval the parser\'s syntax-error, since strict code cannot bind eval', () => {
    assert.deepEqual(listRules(`${META}const eval = () => 0;\neval('1');\n`), ['syntax-error']);
  });

  it('places each finding at the refused node, sorted by line and then column', () => {
    const text = [
      "export const meta = { name: 'p', description: 'd', x: f() }",
      "require('a')",
      'Date.now(); Math.random()',
      'export const y = 1',
      "import 'z'",
      '',
    ].join('\n');

    assert.deepEqual(listFindings(text), [
      `meta-not-literal ${locate(text, 'f()')}`,
      `global-undefined ${locate(text, 'require')}`,
      `clock-unavailable ${locate(text, 'Date')}`,
      `random-unavailable ${locate(text, 'Math')}`,
      `script-export ${locate(text, 'export const y')}`,
      `script-import ${locate(text, 'import')}`,
    ]);
  });

  it('places a finding as an editor shows the script, with no byte order mark and a lone CR as a line break', () => {
    assert.deepEqual(listFindings("\uFEFFexport const meta = { name: '', description: 'd' }\n"), ['meta-name-invalid 1:29']);
    assert.deepEqual(listFindings('\uFEFFreturn 1\n'), ['meta-not-first 1:1']);
    assert.deepEqual(listFindings("export const meta = { name: 'p', description: 'd' }\rconst x = 1\rreturn Date.now()\r"), ['clock-unavailable 3:8']);
    assert.deepEqual(listFindings("export const meta = { name: 'p', description: 'd' }\r\nconst x = 1\r\nreturn Date.now()\r\n"), ['clock-unavailable 3:8']);
  });

  it('names the file as given and the refused code in each message', () => {
    const text = `${META}undeclared = 1;\nrequire('a');\nreturn [meta, () => arguments];\n`;

    assert.deepEqual(checkContract(text, 'any/path.js').map((finding) => `${finding.file} ${finding.message}`), [
      'any/path.js The script assigns undeclared, which the runtime does not define',
      'any/path.js The script reads require, which the runtime does not define',
      'any/path.js The script reads meta, which the runtime does not define after the meta statement',
      'any/path.js The script reads arguments where no function binds it',
    ]);
  });

  it('names a joiner inside an undefined name by its JavaScript escape', () => {
    assert.deepEqual(checkContract(`${META}return a\u200Db;\n`, 'script.js').map((finding) => `${finding.rule} ${finding.message}`), [
      'global-undefined The script reads a\\u{200D}b, which the runtime does not define',
    ]);
  });

  it('gives each global-undefined finding the fix that fits the name it reports', () => {
    const text = `${META}require('a');\nprocess;\nreturn [meta, () => arguments];\n`;

    assert.deepEqual(checkContract(text, 'script.js').map((finding) => `${finding.rule} ${finding.fix}`), [
      'global-undefined Declare the name, or pass the value through args',
      'global-undefined Declare the name, or pass the value through args',
      'global-undefined Copy the values the body needs into a constant of another name',
      'global-undefined Read it only inside a function that is not an arrow function',
    ]);
  });

  it('reports global-undefined once per name, at its first occurrence that counts', () => {
    const text = `${META}typeof later;\nlater;\nlater;\n`;
    assert.deepEqual(listFindings(text), ['global-undefined 3:1']);
  });

  it('reports each refused node of the meta object and skips the name and description checks then', () => {
    const text = "export const meta = { name: x, description: 5, a: `${1}`, b: [1, , 2], ['c']: 1, d() {}, constructor: 1 };\n";
    assert.deepEqual(listFindings(text), [
      `meta-not-literal ${locate(text, 'x,')}`,
      `meta-not-literal ${locate(text, '`${1}`')}`,
      `meta-not-literal ${locate(text, '[1, , 2]')}`,
      `meta-not-literal ${locate(text, "['c']")}`,
      `meta-not-literal ${locate(text, 'd()')}`,
      `meta-not-literal ${locate(text, 'constructor')}`,
    ]);
  });

  it('passes the script that the build gives for the modules fixture', async () => {
    const result = await build({ entry: MODULES_ENTRY, out: join(FIXTURES, 'modules', 'out.js'), write: false });

    assert.equal(result.ok, true);
    assert.deepEqual(checkContract(result.script, 'out.js'), []);
  });
});

describe('checkContract on the schema of an agent() call', () => {
  /**
   * @param {string} body The script after its meta statement.
   * @returns {string[]} Each finding of the script as `<rule> <line>:<column>`.
   */
  function listBodyFindings(body) {
    return listFindings(`${META}${body}`);
  }

  /**
   * @param {string} body The script after its meta statement.
   * @param {string} code
   * @returns {string} The schema-api-refused finding at the first copy of `code` in the script.
   */
  function placeSchemaFinding(body, code) {
    return `schema-api-refused ${locate(`${META}${body}`, code)}`;
  }

  it('reports a schema literal in the call that holds anyOf, oneOf or allOf at its root, with the keyword and the fix', () => {
    for (const keyword of ['anyOf', 'oneOf', 'allOf']) {
      const findings = checkContract(`${META}await agent('p', { schema: { type: 'object', ${keyword}: [{ required: ['a'] }] } })\n`, 'script.js');

      assert.deepEqual(findings.map(({ rule, message, fix, line, column }) => ({ rule, message, fix, line, column })), [{
        rule: 'schema-api-refused',
        message: `The script passes agent() a schema that holds ${keyword} at its root, which the API refuses, so on the runtime the agent of the call fails and agent() returns null`,
        fix: 'Move the keyword under a property',
        line: 2,
        column: 46,
      }]);
    }
  });

  it('reports a const that the call names, by name or by shorthand, once however many calls pass it, at its keyword', () => {
    const named = "const REVIEW_SCHEMA = { type: 'object', anyOf: [{ required: ['a'] }] }\nawait agent('p', { label: 'review', schema: REVIEW_SCHEMA })\nawait agent('q', { schema: REVIEW_SCHEMA })\n";
    const shorthand = "const schema = { type: 'object', oneOf: [{ required: ['a'] }] }\nawait agent('p', { schema })\n";
    const inFunction = "const S = { type: 'object', allOf: [{ required: ['a'] }] }\nconst run = async () => { { return agent('p', { schema: S }) } }\nreturn run()\n";

    assert.deepEqual(listBodyFindings(named), [placeSchemaFinding(named, 'anyOf')]);
    assert.deepEqual(listBodyFindings(shorthand), [placeSchemaFinding(shorthand, 'oneOf')]);
    assert.deepEqual(listBodyFindings(inFunction), [placeSchemaFinding(inFunction, 'allOf')]);
  });

  it('reports a const that a function body or a switch case declares, for a call in the same scope', () => {
    const inBody = "const run = async () => { const S = { type: 'object', anyOf: [{ required: ['a'] }] }; return agent('p', { schema: S }) }\nreturn run()\n";
    const inCase = "switch (args.mode) { case 'a': const S = { type: 'object', oneOf: [{ required: ['a'] }] }; await agent('p', { schema: S }) }\n";

    assert.deepEqual(listBodyFindings(inBody), [placeSchemaFinding(inBody, 'anyOf')]);
    assert.deepEqual(listBodyFindings(inCase), [placeSchemaFinding(inCase, 'oneOf')]);
  });

  it('reports a keyword written as a string key, or after a spread or a computed key, at the first keyword read', () => {
    const stringKey = "await agent('p', { schema: { type: 'object', 'allOf': [{}], anyOf: [{}] } })\n";
    const afterSpread = "const base = { type: 'object' }\nawait agent('p', { schema: { ...base, [args.key]: 1, oneOf: [{}] } })\n";
    const replaced = "await agent('p', { schema: { type: 'object', anyOf: [{}], oneOf: [{}], anyOf: [{}] } })\n";

    assert.deepEqual(listBodyFindings(stringKey), [placeSchemaFinding(stringKey, "'allOf'")]);
    assert.deepEqual(listBodyFindings(afterSpread), [placeSchemaFinding(afterSpread, 'oneOf')]);
    assert.deepEqual(listBodyFindings(replaced), [placeSchemaFinding(replaced, 'oneOf')]);
  });

  it('reports a root type that a getter, or a spread or a computed key after the type key, may give, and a list that holds a spread beside an item', () => {
    const typeGetter = "await agent('p', { schema: { get type() { return 'object' }, anyOf: [{}] } })\n";
    const typeAfterSpread = "await agent('p', { schema: { ...args.base, type: 'object', anyOf: [...args.more, {}] } })\n";
    const typeBeforeSpread = "await agent('p', { schema: { type: 'string', ...args.base, anyOf: [{}] } })\n";
    const typeTemplate = "await agent('p', { schema: { type: `object`, anyOf: [{}] } })\nawait agent('q', { schema: { type: `${args.type}`, oneOf: [{}] } })\n";

    assert.deepEqual(listBodyFindings(typeGetter), [placeSchemaFinding(typeGetter, 'anyOf')]);
    assert.deepEqual(listBodyFindings(typeAfterSpread), [placeSchemaFinding(typeAfterSpread, 'anyOf')]);
    assert.deepEqual(listBodyFindings(typeBeforeSpread), [placeSchemaFinding(typeBeforeSpread, 'anyOf')]);
    assert.deepEqual(listBodyFindings(typeTemplate), [placeSchemaFinding(typeTemplate, 'anyOf'), placeSchemaFinding(typeTemplate, 'oneOf')]);
  });

  it('reports a schema literal of a call whose options spread values before the schema, and of an optional call', () => {
    const body = "const quick = { model: 'haiku' }\nawait agent('p', { ...quick, schema: { type: 'object', anyOf: [{}] } })\nawait agent?.('q', { schema: { type: 'object', oneOf: [{}] } })\n";

    assert.deepEqual(listBodyFindings(body), [placeSchemaFinding(body, 'anyOf'), placeSchemaFinding(body, 'oneOf')]);
  });

  it('reports a schema literal that also breaks another rule of the schema, which agent() checks when the call runs', () => {
    const body = "await agent('p', { schema: { type: 'object', properties: 1, anyOf: [{ required: ['a'] }] } })\n";

    assert.deepEqual(listBodyFindings(body), [placeSchemaFinding(body, 'anyOf')]);
  });

  it('reports no keyword whose value may be undefined or breaks the compile, and no root type the source shows is not object', () => {
    const bodies = [
      "await agent('p', { schema: { type: 'object', anyOf: undefined } })\n",
      "await agent('p', { schema: { type: 'object', anyOf: args.strict ? [{ required: ['a'] }] : undefined } })\n",
      "const anyOf = [{ required: ['a'] }]\nawait agent('p', { schema: { type: 'object', anyOf } })\n",
      "await agent('p', { schema: { type: 'object', oneOf: [] } })\n",
      "await agent('p', { schema: { type: 'object', allOf: [...args.parts] } })\n",
      "await agent('p', { schema: { type: 'object', anyOf: [{}], anyOf: undefined } })\n",
      "await agent('p', { schema: { anyOf: [{ required: ['a'] }] } })\n",
      "await agent('p', { schema: { type: 'string', anyOf: [{ minLength: 1 }] } })\n",
      "await agent('p', { schema: { ...args.base, type: 'array', oneOf: [{}] } })\n",
      "await agent('p', { schema: { type: ['object'], anyOf: [{}] } })\n",
      "await agent('p', { schema: { type: { name: 'object' }, anyOf: [{}] } })\n",
      "await agent('p', { schema: { type: `string`, anyOf: [{}] } })\n",
      "await agent('p', { schema: { type: () => 'object', anyOf: [{}] } })\n",
      "await agent('p', { schema: { type() { return 'object' }, anyOf: [{}] } })\n",
    ];

    for (const body of bodies) assert.deepEqual(listBodyFindings(body), [], body);
  });

  it('reports no schema whose keyword lies below the root or that the source does not show as an object literal', () => {
    const bodies = [
      "await agent('p', { schema: { type: 'object', properties: { a: { anyOf: [{ type: 'string' }] } } } })\n",
      "await agent('p', { schema: { type: 'object', ['anyOf']: [{}] } })\n",
      "await agent('p', { schema: { type: 'object', anyOf: [{}], ...args.extra } })\n",
      "await agent('p', { schema: { type: 'object', oneOf: [{}], [args.key]: 1 } })\n",
      "await agent('p', { schema: { type: 'object', anyOf() { return [{}] }, get oneOf() { return [{}] } } })\n",
      "const S = { type: 'object', anyOf: [{}] }\nconst run = (S) => agent('p', { schema: S })\nreturn run(args.schema)\n",
      "let S = { type: 'object', anyOf: [{}] }\nawait agent('p', { schema: S })\n",
      "{ const S = { type: 'object', anyOf: [{}] } }\nconst S = args.schema\nawait agent('p', { schema: S })\n",
      "const [S] = [{ type: 'object', anyOf: [{}] }]\nawait agent('p', { schema: S })\n",
      "await agent('p', { schema: { type: 'object', anyOf: [{}] }, ...args.opts })\n",
      "await agent('p', { schema: { type: 'object', anyOf: [{}] }, [args.key]: 1 })\n",
      "await agent(...args.prompts, { schema: { type: 'object', anyOf: [{}] } })\n",
      "const makeSchema = () => ({ type: 'object', anyOf: [{}] })\nawait agent('p', { schema: makeSchema() })\n",
      "await agent('p', { schema: args.schema })\n",
      "const agent = async () => null\nawait agent('p', { schema: { type: 'object', anyOf: [{}] } })\n",
      "await agent('p', { schema: { type: 'object', anyOf: [{}] }, schema: { type: 'object' } })\n",
    ];

    for (const body of bodies) assert.deepEqual(listBodyFindings(body), [], body);
  });

  it('reports a schema that a built script takes from the scope of a module, at the keyword in that scope', async () => {
    const schemas = { 'schemas.js': `export const label = 'review';\nexport const S = ${REFUSED_SCHEMA};\n` };
    const forms = [
      { ...schemas, 'entry.js': "import { S, label } from './schemas.js';\nawait agent('p', { label, schema: S });\n" },
      { ...schemas, 'entry.js': "import { S as R } from './schemas.js';\nawait agent('p', { schema: R });\n" },
      { 'schemas.js': `const T = ${REFUSED_SCHEMA};\nexport { T as S };\n`, 'entry.js': "import { S } from './schemas.js';\nawait agent('p', { schema: S });\n" },
      { 'schema.js': `export default ${REFUSED_SCHEMA}\n`, 'entry.js': "import schema from './schema.js';\nawait agent('p', { schema });\n" },
      { 'schema.js': `export default (${REFUSED_SCHEMA});\n`, 'entry.js': "import schema from './schema.js';\nawait agent('p', { schema });\n" },
      { 'schema.js': `export const label = 'review';\nexport default ${REFUSED_SCHEMA}\n`, 'entry.js': "import schema, { label } from './schema.js';\nawait agent('p', { label, schema });\n" },
      { ...schemas, 'entry.js': "import * as all from './schemas.js';\nawait agent('p', { schema: all.S });\n" },
      { 'b.js': `export const S = ${REFUSED_SCHEMA};\n`, 'a.js': "import { S } from './b.js';\nexport { S };\n", 'entry.js': "import { S } from './a.js';\nawait agent('p', { schema: S });\n" },
      { ...schemas, 'roles/critic.js': "import { S } from '../schemas.js';\nexport const review = (prompt) => agent(prompt, { schema: S });\n", 'entry.js': "import { review } from './roles/critic.js';\nawait review('p');\n" },
      { ...schemas, 'role.js': "import * as all from './schemas.js';\nexport const review = (prompt) => agent(prompt, { schema: all.S });\n", 'entry.js': "import { review } from './role.js';\nawait review('p');\n" },
      { ...schemas, 'role.js': "import { S } from './schemas.js';\nexport const review = (prompt) => agent(prompt, { schema: S });\n", 'entry.js': "import { S } from './schemas.js';\nimport { review } from './role.js';\nawait agent('p', { schema: S });\nawait review('q');\n" },
    ];

    for (const files of forms) {
      const script = await buildScript(files);
      assert.deepEqual(listFindings(script), [`schema-api-refused ${locate(script, 'anyOf')}`], script);
    }
  });

  it('reports no schema of a module that the source does not give as an object literal, or that no call reads', async () => {
    const forms = [
      { 'schemas.js': `export const S = Object.freeze(${REFUSED_SCHEMA});\n`, 'entry.js': "import { S } from './schemas.js';\nawait agent('p', { schema: S });\n" },
      { 'schemas.js': `export const makeSchema = () => (${REFUSED_SCHEMA});\n`, 'entry.js': "import { makeSchema } from './schemas.js';\nawait agent('p', { schema: makeSchema() });\n" },
      { 'schemas.js': `const S = ${REFUSED_SCHEMA};\nexport const T = S;\n`, 'entry.js': "import { T } from './schemas.js';\nawait agent('p', { schema: T });\n" },
      { 'schema.js': `const S = ${REFUSED_SCHEMA};\nexport default S;\n`, 'entry.js': "import schema from './schema.js';\nawait agent('p', { schema });\n" },
      { 'schemas.js': `export const S = ${REFUSED_SCHEMA};\n`, 'entry.js': "import * as all from './schemas.js';\nawait agent('p', { schema: all['S'] });\nawait agent('q', { schema: all?.S });\nconst again = all;\nawait agent('r', { schema: again.S });\n" },
      { 'schemas.js': `const S = ${REFUSED_SCHEMA};\nexport const group = { S };\n`, 'entry.js': "import * as all from './schemas.js';\nawait agent('p', { schema: all.group.S });\n" },
      { 'schemas.js': `export const S = ${REFUSED_SCHEMA};\nexport const T = { type: 'object' };\n`, 'entry.js': "import { T } from './schemas.js';\nawait agent('p', { schema: T });\n" },
      { 'schema.json': '{ "type": "object", "anyOf": [{ "required": ["a"] }] }\n', 'entry.js': "import schema from './schema.json';\nawait agent('p', { schema });\n" },
      { 'schema.md': `${REFUSED_SCHEMA}\n`, 'entry.js': "import schema from './schema.md';\nawait agent('p', { schema });\n" },
      { 'schemas.js': `export const S = ${REFUSED_SCHEMA};\n`, 'entry.js': "import { S } from './schemas.js';\nconst callAgent = (prompt, opts) => agent(prompt, opts);\nawait callAgent('p', { schema: S });\n" },
    ];

    for (const files of forms) {
      const script = await buildScript(files);
      assert.deepEqual(listFindings(script), [], script);
    }
  });

  it('reads a hand-written scope only in the exact form a build writes, with the script\'s global Object and Symbol', () => {
    const scope = (name, body, exports, tag = "{ value: 'Module' }") => `const ${name} = Object.freeze(Object.defineProperty((() => {\n${body}\nreturn { __proto__: null${exports === '' ? '' : `, ${exports}`} }; })(), Symbol.toStringTag, ${tag}));\n`;
    const call = "return await agent('p', { schema: S });\n";
    const exact = scope('M', `const S = ${REFUSED_SCHEMA};`, 'S');
    const found = [
      `${exact}const { S } = M;\n${call}`,
      `${scope('M', `const P = ${REFUSED_SCHEMA};`, '["__proto__"]: P')}const { ["__proto__"]: S } = M;\n${call}`,
      `${exact}const { S, ...rest } = M;\n${call}`,
      `${exact}{ const { S } = M; return await agent('p', { schema: S }); }\n`,
      `${exact}${scope('R', "const all = M;\nconst run = () => agent('p', { schema: all.S });", 'run')}const { run } = R;\nreturn await run();\n`,
      `${scope('M', `const D = { default: ${REFUSED_SCHEMA} }.default;`, 'default: D')}const { default: S } = M;\n${call}`,
      `const S = { default: ${REFUSED_SCHEMA} }.default;\n${call}`,
    ];
    const none = [
      `${scope('M', `const S = ${REFUSED_SCHEMA};`, 'S', "{ value: 'Other' }")}const { S } = M;\n${call}`,
      `${exact.replace('(() => {', '(async () => {')}const { S } = M;\n${call}`,
      `${exact.replace('(() => {', '(function () {')}const { S } = M;\n${call}`,
      `${scope('M', `const S = ${REFUSED_SCHEMA};\nif (args.early) return { S: {} };`, 'S')}const { S } = M;\n${call}`,
      `${exact.replace('__proto__: null, ', '')}const { S } = M;\n${call}`,
      `${scope('M', `const S = ${REFUSED_SCHEMA};`, 'S, ...args.more')}const { S } = M;\n${call}`,
      `${scope('M', '', `S: ${REFUSED_SCHEMA}`)}const { S } = M;\n${call}`,
      `const Object = { freeze: (value) => value, defineProperty: (value) => value };\n${exact}const { S } = M;\n${call}`,
      `const Symbol = { toStringTag: 'x' };\n${exact}const { S } = M;\n${call}`,
      `${exact}const { S = {} } = M;\n${call}`,
      `${exact}const { S: { a: S } } = M;\n${call}`,
      `${exact}const run = (M) => { const { S } = M; return agent('p', { schema: S }); };\nreturn await run(args.other);\n`,
      `${exact}const run = () => { var M = args.other; const { S } = M; return agent('p', { schema: S }); };\nreturn await run();\n`,
      `${exact}let { S } = M;\n${call}`,
      `${exact}const { T: S } = M;\n${call}`,
      `${exact}const { [args.key]: S } = M;\n${call}`,
      `${exact}const { S } = M.S;\n${call}`,
      `${scope('A', 'const { S } = B;', 'S')}${scope('B', 'const { S } = A;', 'S')}const { S } = A;\n${call}`,
      `${scope('M', `let S = ${REFUSED_SCHEMA};`, 'S')}const { S } = M;\n${call}`,
      `${scope('M', `const T = ${REFUSED_SCHEMA};\nconst S = T;`, 'S')}const { S } = M;\n${call}`,
      `${scope('M', `const T = ${REFUSED_SCHEMA};\nconst S = M;`, 'S')}const { S: N } = M;\nreturn await agent('p', { schema: N.T });\n`,
      `const make = () => {\n${exact}return M;\n};\nconst { S } = make();\n${call}`,
      `${scope('M', `const agent = async () => null;\nconst S = ${REFUSED_SCHEMA};\nconst run = () => agent('p', { schema: S });`, 'run')}const { run } = M;\nreturn await run();\n`,
      `${scope('M', `const D = { default: ${REFUSED_SCHEMA}, other: 1 }.default;`, 'default: D')}const { default: S } = M;\n${call}`,
      `${exact.replace('const M =', 'const N = 1, M =')}const { S } = M;\n${call}`,
      `const note = '__dwfb_x = Object.freeze(Object.defineProperty((() => {';\nconst S = args.schema;\n${call}`,
      `${scope('M', "const S = { type: 'object', anyOf: undefined };", 'S')}const { S } = M;\n${call}`,
      `${scope('M', "const S = { type: 'object', anyOf: [] };", 'S')}const { S } = M;\n${call}`,
      `${scope('M', "const S = { type: 'array', anyOf: [{ required: ['a'] }] };", 'S')}const { S } = M;\n${call}`,
      `${exact}const all = M;\nreturn await agent('p', { schema: all['S'] });\n`,
      `${exact}const all = M;\nreturn await agent('p', { schema: all?.S });\n`,
      `${scope('M', `const S = ${REFUSED_SCHEMA};\nconst group = { S };`, 'group')}const all = M;\nreturn await agent('p', { schema: all.group.S });\n`,
      `${exact}const all = M;\nconst again = all;\nreturn await agent('p', { schema: again.S });\n`,
    ];

    for (const body of found) assert.deepEqual(listBodyFindings(body), [placeSchemaFinding(body, 'anyOf')], body);
    for (const body of none) assert.deepEqual(listBodyFindings(body).filter((finding) => finding.startsWith('schema-api-refused')), [], body);
  });
});

/**
 * Builds the sources, written into a new folder, with no contract check.
 * @param {Record<string, string>} files Each source's text after the entry's meta statement, by its path in
 *   the folder. `entry.js` gets the meta statement.
 * @returns {Promise<string>} The built script.
 */
async function buildScript(files) {
  const folder = await realpath(await makeTemporaryFolder('dwfb-contract-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), path === 'entry.js' ? `${META}${text}` : text);
  }
  const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false, validate: false });

  assert.equal(result.ok, true, JSON.stringify(result.findings));
  return result.script;
}
