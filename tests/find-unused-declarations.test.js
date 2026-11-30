import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from 'acorn';
import { analyzeSource, DEFAULT_EXPORT_LOCAL } from '../src/analyze-source.js';
import { findUnusedDeclarations, listTopLevelStatements } from '../src/find-unused-declarations.js';
import { PARSE_OPTIONS } from '../src/parse-source.js';

const FOLDER = '/work/';
const ENTRY_FILE = `${FOLDER}entry.js`;
const META = "export const meta = { name: 'p', description: 'd' };\n";

/**
 * @param {string} text A module.
 * @returns {import('../src/find-unused-declarations.js').TopLevelStatement[]}
 */
function listStatements(text) {
  const comments = [];
  const program = parse(text, { ...PARSE_OPTIONS, onComment: comments });
  return listTopLevelStatements(program, text, comments, DEFAULT_EXPORT_LOCAL);
}

/**
 * @param {string} text A module of one statement, or of statements whose last is the one to read.
 * @returns {string[]} The names the module's last statement declares as a candidate.
 */
function readLastNames(text) {
  return listStatements(text).at(-1).names;
}

/**
 * Builds the sources that loadSources would read, with each `./<name>` specifier naming `/work/<name>`.
 * A name that ends in `.md` is a text file, and every other a module.
 * @param {Record<string, string>} texts The entry's text under `entry.js`, then each source's text by its name.
 */
function makeSources(texts) {
  return Object.entries(texts).map(([name, text]) => {
    const file = `${FOLDER}${name}`;
    const kind = name.endsWith('.md') ? 'text' : 'module';
    const analysis = kind === 'module' ? analyzeSource(text, file, file === ENTRY_FILE, true) : null;
    assert.deepEqual(analysis?.findings ?? [], [], name);
    const dependencies = (analysis?.imports ?? []).map((record) => ({ record, target: `${FOLDER}${record.specifier.slice(2)}` }));
    return { file, loaderFile: file, kind, text, analysis, dependencies, includes: [] };
  });
}

/**
 * @param {Record<string, string>} texts
 * @returns {Record<string, string[]>} The names of each module's unused declarations, by the module's name.
 */
function listUnusedNames(texts) {
  const unused = findUnusedDeclarations(makeSources(texts));
  return Object.fromEntries([...unused].map(([file, statements]) => [file.slice(FOLDER.length), statements.flatMap((statement) => statement.names)]));
}

describe('listTopLevelStatements', () => {
  it('takes each function declaration as a candidate, exported or not', () => {
    assert.deepEqual(readLastNames('function f() { return g(); }\n'), ['f']);
    assert.deepEqual(readLastNames('export async function f() {}\n'), ['f']);
    assert.deepEqual(readLastNames('export function* f() {}\n'), ['f']);
    assert.deepEqual(readLastNames('export default function f() {}\n'), ['f']);
    assert.deepEqual(readLastNames('export default function () {}\n'), [DEFAULT_EXPORT_LOCAL]);
  });

  it('takes a const as a candidate when each initializer is effect-free', () => {
    const effectFree = [
      "'text'", '1', '1n', 'true', 'null', '/a/g', '`a${1}${"b" + 2}`', '"a" + 1',
      'function () { return missing(); }', '(x = missing()) => missing()',
      '{ a: 1, b: [2, {}], get c() { return missing; }, set c(v) {}, m() {} }', '[1, , 2]',
      '-1', '+1', '!0', '-1n', '!/a/', 'imported', 'declaredFunction', 'above', '`${textAbove}`',
    ];

    for (const initializer of effectFree) {
      const text = `import { imported } from './m.js';\nfunction declaredFunction() {}\nconst above = {};\nconst textAbove = 'a' + 1;\nconst value = ${initializer};\n`;
      assert.deepEqual(readLastNames(text), ['value'], initializer);
    }
    assert.deepEqual(readLastNames('export const a = 1, b = () => a;\n'), ['a', 'b']);
    assert.deepEqual(readLastNames('export default { a: 1 };\n'), [DEFAULT_EXPORT_LOCAL]);
  });

  it('keeps each statement that has or may have an effect, and each other kind of declaration', () => {
    const kept = [
      'const value = log("x");', 'const value = agent("p", { label: "r" });', 'const value = args;', 'const value = budget;',
      'const value = new Map();', 'const value = other.member;', 'const value = class {};', 'const value = tag`a`;',
      'const value = `${call()}`;', 'const value = `${imported}`;', 'const value = imported + "";', 'const value = `${above}`;',
      'const value = { ...above };', 'const value = { [key]: 1 };', 'const value = [...above];', 'const value = +1n;', 'const value = -/a/;', 'const value = +/a/;',
      'const value = -above;', 'const value = typeof above;', 'const value = 1, other = call();', 'const { value } = above;',
      'const value = later;', 'let value = 1;', 'var value = 1;', 'class Value {}', 'export class Value { static { log("s"); } }',
      'export default class {}', 'export default call();', 'call();', 'if (above) call();',
    ];

    for (const statement of kept) {
      const text = `import { imported } from './m.js';\nconst above = {};\n${statement}\nconst later = 1;\n`;
      assert.deepEqual(listStatements(text)[1].names, [], statement);
    }
  });

  it('takes a text expression as effect-free only while its length is at most 2 ** 24 characters', () => {
    const lines = ["const s0 = 'xxxxxxxxxxxxxxxx';"];
    for (let index = 1; index <= 21; index += 1) lines.push(`const s${index} = s${index - 1} + s${index - 1};`);
    lines.push('const atBound = `${s19}${s19}`;', 'const pastBound = `${s20}${s20}`;', 'const fromPastBound = s21 + 1;');
    const statements = listStatements(`${lines.join('\n')}\n`);

    assert.deepEqual(statements[20].names, ['s20']);
    assert.deepEqual(statements[21].names, []);
    assert.deepEqual(statements.slice(22).map((statement) => statement.names), [['atBound'], [], []]);
  });

  it('lists the candidate names each statement reads, past name positions, shadowing names and its own names', () => {
    const text = [
      'const helper = () => other;',
      'export const other = 1;',
      'export function viaTypeof() { return typeof hidden; }',
      'export const hidden = 2;',
      'export const short = { other, key: 1 };',
      'export function withDefault(x = other) { return x; }',
      'function shadowed(other) { return other.hidden + shadowed(); }',
      'export { other as renamed };',
      'helper();',
      'label: for (;;) break label;',
      '',
    ].join('\n');

    assert.deepEqual(listStatements(text).map((statement) => statement.reads), [['other'], [], ['hidden'], [], ['other'], ['other'], [], ['helper'], []]);
  });

  it('starts a candidate at the comments directly above it, each on lines of its own with no blank line between', () => {
    const text = [
      'call();',
      '',
      '// kept apart by a blank line',
      '',
      '/** First. */',
      '// @unreached second',
      'export function blanked() {} // after',
      'call(); /* after code */',
      'export function codeAbove() {}',
      '/* a */ /* b */',
      'function sharedLine() {}',
      '',
    ].join('\n');
    const statements = listStatements(text);

    assert.equal(statements[1].start, text.indexOf('/** First. */'));
    assert.equal(statements[1].end, text.indexOf(' // after'));
    assert.equal(statements[3].start, text.indexOf('export function codeAbove'));
    assert.equal(statements[4].start, text.indexOf('function sharedLine'));
  });
});

describe('findUnusedDeclarations', () => {
  it('needs each export an import names, whether or not the importer reads it, and the names kept statements read', () => {
    assert.deepEqual(listUnusedNames({
      'entry.js': `${META}import { reader } from './a.js';\nimport './b.js';\nreturn 1;\n`,
      'a.js': 'const helper = () => other;\nexport const other = 1;\nexport const reader = () => 1;\nfunction onlyForDropped() {}\nexport function dropped() { return onlyForDropped(); }\nhelper();\n',
      'b.js': 'export const unread = 1;\n',
    }), { 'entry.js': [], 'a.js': ['onlyForDropped', 'dropped'], 'b.js': ['unread'] });
  });

  it('unites the imports of every source, and keeps every export of a module that a source imports as a namespace', () => {
    assert.deepEqual(listUnusedNames({
      'entry.js': `${META}import { a } from './shared.js';\nimport { fromOther } from './other.js';\nimport * as ns from './spread.js';\nreturn [a, fromOther, ns];\n`,
      'other.js': "import { b as renamed } from './shared.js';\nexport const fromOther = 1;\n",
      'shared.js': 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\nconst local = 4;\nexport { local as listed };\n',
      'spread.js': 'export const x = 1;\nexport default 2;\nconst notExported = 3;\n',
    }), { 'entry.js': [], 'other.js': [], 'shared.js': ['c', 'local'], 'spread.js': ['notExported'] });
  });

  it('needs the local name of a default export and of an export list', () => {
    assert.deepEqual(listUnusedNames({
      'entry.js': `${META}import named, { listed } from './a.js';\nimport anonymous from './b.js';\nreturn [named, listed, anonymous];\n`,
      'a.js': 'export default function named() {}\nconst local = 1;\nexport { local as listed };\nconst unused = 2;\n',
      'b.js': 'export default { a: 1 };\nexport const unused = 2;\n',
    }), { 'entry.js': [], 'a.js': ['unused'], 'b.js': ['unused'] });
  });

  it('names no declaration of a text file', () => {
    const unused = findUnusedDeclarations(makeSources({ 'entry.js': `${META}import t from './t.md';\nreturn t;\n`, 't.md': 'const a = 1;\n' }));
    assert.deepEqual([...unused.keys()], [ENTRY_FILE]);
  });
});
