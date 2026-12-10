import assert from 'node:assert/strict';
import { readFile, readdir, realpath, rm, symlink, writeFile, mkdir } from 'node:fs/promises';
import { join, parse as parsePath, relative, sep } from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { parse } from 'acorn';
import { build, cover, sweep } from 'dynamic-workflow-bundler';
import { BANNER_END, BANNER_START } from '../src/banner.js';
import { compileBuiltScript, placeContractFinding } from '../src/build.js';
import { SCRIPT_BYTE_LIMIT } from '../src/check-contract.js';
import { FIXES } from '../src/finding.js';
import { PARSE_OPTIONS } from '../src/parse-source.js';
import { READ_BYTE_LIMIT } from '../src/read-byte-limit.js';
import { FIXTURES, MODULES_ENTRY } from './support/fixture-paths.js';
import { runBuiltScript } from './support/run-built-script.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';
import { writeCompileOverflowEntry } from './support/write-compile-overflow-entry.js';
import { writeSizedFile } from './support/write-sized-file.js';

const BUILD_FOLDER_PREFIX = 'dwfb-build-';

after(removeTemporaryFolders);

/**
 * @param {string} firstPath
 * @param {string} secondPath
 * @returns {boolean} True when the two paths sit on one drive.
 */
function hasSameRoot(firstPath, secondPath) {
  return parsePath(firstPath).root.toLowerCase() === parsePath(secondPath).root.toLowerCase();
}

/** @param {string} path */
function formatForwardSlashes(path) {
  return path.split('\\').join('/');
}

/**
 * @param {string} folder A fixture folder, relative to the fixtures folder.
 * @param {string} file A reported path, relative to the working directory.
 */
function formatFixturePath(folder, file) {
  return formatForwardSlashes(relative(join(FIXTURES, folder), join(process.cwd(), file)));
}

describe('build of the modules fixture', async () => {
  const result = await build({ entry: MODULES_ENTRY, out: join(FIXTURES, 'modules', 'out.js'), write: false });

  it('finds nothing', () => {
    assert.deepEqual(result.findings, []);
    assert.equal(result.ok, true);
  });

  it('runs every import and export form as ES modules do, apart from a namespace that is frozen, not sealed', async () => {
    const { value, logLines } = await runBuiltScript(result.script, { task: 'check' });

    assert.deepEqual(logLines, ['counter', 'greet', 'shapes', 'side effect', 'reader', 'prompt', 'entry']);
    assert.deepEqual(value, {
      countBeforeImport: 1,
      count: 2,
      sharedCount: 2,
      greeting: 'Hello, agent. Call 3.',
      greetName: 'default',
      shapesDefault: 'shapes default',
      isNamespaceFrozen: true,
      namespaceKeys: ['Square', 'corners', 'default', 'delayed', 'tall', 'width'],
      namespaceDefault: 'shapes default',
      area: 9,
      kind: 'square',
      corners: ['top', 'bottom'],
      delayed: 'later',
      width: 2,
      tall: 3,
      prompt: "First line of the prompt.\nimport { nothing } from './nowhere.js';\n    An indented line.",
      task: 'check',
    });
  });

  it('lists every source file, entry first', () => {
    const sources = result.sources.map((file) => formatFixturePath('modules', file));
    assert.deepEqual(sources, ['entry.js', 'lib/counter.js', 'lib/greet.js', 'lib/shapes.js', 'lib/side-effect.js', 'lib/reader.js', 'lib/prompt.mjs']);
  });

  it('keeps each line that is not an import or export byte for byte, at a fixed distance from the first line of its file', async () => {
    const builtLines = result.script.split('\n');

    for (const path of ['lib/counter.js', 'lib/greet.js', 'lib/shapes.js', 'lib/reader.js', 'lib/prompt.mjs']) {
      const moduleLines = (await readFile(join(FIXTURES, 'modules', path), 'utf8')).replace(/\n$/, '').split('\n');
      const firstLine = builtLines.indexOf(`// ${path}`) + 2;
      moduleLines.forEach((line, index) => {
        if (!/^(import|export) /.test(line)) assert.equal(builtLines[firstLine + index], line, `${path} line ${index + 1}`);
      });
      assert.match(builtLines[firstLine + moduleLines.length], /^return \{ __proto__: null/);
    }

    const entryLines = (await readFile(MODULES_ENTRY, 'utf8')).split('\n');
    const entryRestStart = builtLines.length - (entryLines.length - 4);
    assert.deepEqual(builtLines.slice(0, 4), entryLines.slice(0, 4));
    entryLines.slice(4).forEach((line, index) => {
      if (!line.startsWith('import ')) assert.equal(builtLines[entryRestStart + index], line, `entry line ${index + 5}`);
    });
  });

  it('opens with the meta statement, then the banner', () => {
    const lines = result.script.split('\n');
    assert.equal(lines[4], '// Built by dynamic-workflow-bundler from entry.js. Edit the source, not this file.');
  });
});

describe('build findings', () => {
  const cases = [
    { rule: 'syntax-error', file: 'broken.js', line: 2 },
    { rule: 'source-too-deep', file: 'deep.js', line: 1 },
    { rule: 'meta-not-first', file: 'entry.js', line: 1 },
    { rule: 'meta-not-alone', file: 'entry.js', line: 1 },
    { rule: 'meta-reads-import', file: 'entry.js', line: 2 },
    { rule: 'entry-export', file: 'entry.js', line: 2 },
    { rule: 'import-not-relative', file: 'entry.js', line: 2 },
    { rule: 'import-not-default', file: 'entry.js', line: 2 },
    { rule: 'import-not-default', file: 'entry.js', line: 3 },
    { rule: 'import-not-default', file: 'entry.js', line: 4 },
    { rule: 'import-attribute-unknown', file: 'entry.js', line: 2 },
    { rule: 'import-attribute-unknown', file: 'entry.js', line: 3 },
    { rule: 'import-ending-unknown', file: 'entry.js', line: 2 },
    { rule: 'import-ending-unknown', file: 'entry.js', line: 3 },
    { rule: 'import-ending-unknown', file: 'entry.js', line: 4 },
    { rule: 'import-not-found', file: 'entry.js', line: 2 },
    { rule: 'import-kind-conflict', file: 'entry.js', line: 3 },
    { rule: 'source-encoding-invalid', file: 'entry.js', line: 2 },
    { rule: 'json-invalid', file: 'settings.json', line: 4 },
    { rule: 'include-not-found', file: 'entry.js', line: 2 },
    { rule: 'include-misplaced', file: 'entry.js', line: 1 },
    { rule: 'include-misplaced', file: 'entry.js', line: 5 },
    { rule: 'include-misplaced', file: 'entry.js', line: 7 },
    { rule: 'include-misplaced', file: 'part.js', line: 2 },
    { rule: 'include-misplaced', file: 'helper.js', line: 1 },
    { rule: 'include-twice', file: 'entry.js', line: 3 },
    { rule: 'include-twice', file: 'entry.js', line: 4 },
    { rule: 'include-twice', file: 'entry.js', line: 6 },
    { rule: 'part-not-plain', file: 'broken.js', line: 1 },
    { rule: 'part-not-plain', file: 'module.js', line: 1 },
    { rule: 'part-not-plain', file: 'module.js', line: 2 },
    { rule: 'statement-crosses-part', file: 'next.js', line: 1 },
    { rule: 'import-not-exported', file: 'entry.js', line: 2 },
    { rule: 'import-cycle', file: 'second.js', line: 1 },
    { rule: 'import-dynamic', file: 'entry.js', line: 2 },
    { rule: 'import-meta', file: 'location.js', line: 1 },
    { rule: 'export-not-constant', file: 'state.js', line: 1 },
    { rule: 'export-not-constant', file: 'state.js', line: 6 },
    { rule: 'export-from', file: 'barrel.js', line: 1 },
    { rule: 'module-top-level-await', file: 'ready.js', line: 1 },
    { rule: 'module-top-level-return', file: 'ready.js', line: 2 },
    { rule: 'module-top-level-this', file: 'context.js', line: 1 },
    { rule: 'module-top-level-this', file: 'context.js', line: 2 },
    { rule: 'module-top-level-this', file: 'context.js', line: 11 },
    { rule: 'module-top-level-arguments', file: 'context.js', line: 4 },
    { rule: 'module-direct-eval', file: 'reader.js', line: 2 },
    { rule: 'module-reads-entry-name', file: 'reader.js', line: 2 },
    { rule: 'reserved-name', file: 'entry.js', line: 2 },
    { rule: 'reserved-name', file: 'entry.js', line: 3 },
  ];
  const rules = [...new Set(cases.map((each) => each.rule))];

  for (const rule of rules) {
    it(`reports ${rule} with its file and line, and writes nothing`, async () => {
      const folder = join(FIXTURES, 'rules', rule);
      const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js') });
      const found = result.findings.map((finding) => ({ rule: finding.rule, file: formatFixturePath(join('rules', rule), finding.file), line: finding.line }));

      assert.equal(result.ok, false);
      assert.equal(result.script, null);
      assert.deepEqual(found, cases.filter((each) => each.rule === rule));
      assert.ok(result.findings.every((finding) => finding.message !== '' && finding.fix !== '' && finding.column >= 1));
      assert.ok(!(await readdir(folder)).includes('out.js'));
    });
  }

  it('names each file of an import cycle', async () => {
    const folder = join(FIXTURES, 'rules', 'import-cycle');
    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    assert.match(result.findings[0].message, /first\.js -> .*second\.js -> .*first\.js$/);
  });

  it('carries the parser reason in a syntax error', async () => {
    const folder = join(FIXTURES, 'rules', 'syntax-error');
    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    assert.equal(result.findings[0].message, 'Unexpected token');
    assert.equal(result.findings[0].column, 7);
  });

  it('reports source-too-large alone for an entry larger than READ_BYTE_LIMIT, and writes nothing', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    await writeSizedFile(entry, READ_BYTE_LIMIT + 1);
    const entryPath = formatForwardSlashes(relative(await realpath(process.cwd()), await realpath(entry)));

    const result = await build({ entry, out: join(folder, 'out.js') });

    assert.deepEqual(result, {
      ok: false,
      status: 'failed',
      script: null,
      sources: [entryPath],
      findings: [{
        rule: 'source-too-large',
        message: `The entry is ${READ_BYTE_LIMIT + 1} bytes, which is more than the ${READ_BYTE_LIMIT} bytes dwfb reads`,
        fix: FIXES['source-too-large'],
        file: entryPath,
        line: 1,
        column: 1,
      }],
    });
    assert.ok(!(await readdir(folder)).includes('out.js'));
  });

  it('builds a script of READ_BYTE_LIMIT bytes with validate: false, and reports script-too-large alone on the entry for one byte more, with validate on or off', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    await writeFile(entry, "export const meta = { name: 'p', description: 'd' };\nimport notes from './notes.txt';\nreturn notes;\n");
    await writeFile(join(folder, 'notes.txt'), '');
    const emptyScript = (await build({ entry, out, write: false })).script;
    const workFolder = await realpath(process.cwd());
    const entryPath = formatForwardSlashes(relative(workFolder, await realpath(entry)));
    const notesPath = formatForwardSlashes(relative(workFolder, await realpath(join(folder, 'notes.txt'))));

    await writeFile(join(folder, 'notes.txt'), 'a'.repeat(READ_BYTE_LIMIT - Buffer.byteLength(emptyScript)));
    const limitResult = await build({ entry, out, write: false, validate: false });
    await writeFile(join(folder, 'notes.txt'), 'a'.repeat(READ_BYTE_LIMIT - Buffer.byteLength(emptyScript) + 1));
    const largeResult = await build({ entry, out });
    const unvalidatedLargeResult = await build({ entry, out, validate: false });

    assert.equal(Buffer.byteLength(limitResult.script), READ_BYTE_LIMIT);
    assert.equal(limitResult.status, 'built');
    assert.deepEqual(unvalidatedLargeResult, largeResult);
    assert.deepEqual(largeResult, {
      ok: false,
      status: 'failed',
      script: null,
      sources: [entryPath, notesPath],
      findings: [{
        rule: 'script-too-large',
        message: `The built script is ${READ_BYTE_LIMIT + 1} bytes, which is more than the 524288 bytes the runtime reads`,
        fix: FIXES['script-too-large'],
        file: entryPath,
        line: 1,
        column: 1,
      }],
    });
    assert.ok(!(await readdir(folder)).includes('out.js'));
  });
});

describe('build text handling', () => {
  it('reads CRLF as LF and drops a byte order mark', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "\uFEFFexport const meta = { name: 'p', description: 'd' };\r\nimport { value } from './value.js';\r\nreturn value;\r\n");
    await writeFile(join(folder, 'value.js'), '\uFEFFexport const value = `a\r\nb`;\r\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js') });
    const written = await readFile(join(folder, 'out.js'), 'utf8');

    assert.equal(result.ok, true);
    assert.equal(written, result.script);
    assert.ok(!written.includes('\r') && !written.includes('\uFEFF'));
    assert.equal((await runBuiltScript(written, {})).value, 'a\nb');
  });

  it('builds an entry with no import to its own text when the banner is off', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const text = "export const meta = {\n  name: 'plain',\n  description: 'd',\n};\n\nconst done = await agent('x');\nreturn `${done}\nend`;";
    await writeFile(join(folder, 'entry.js'), `\uFEFF${text.replaceAll('\n', '\r\n')}`);

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), banner: false, write: false });

    assert.equal(result.script, text);
  });

  it('puts the banner on its own line when the meta statement ends the file', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'build', 'out.js'), write: false });

    assert.equal(result.script, 'export const meta = { name: "p", description: "d" };\n// Built by dynamic-workflow-bundler from ../entry.js. Edit the source, not this file.\n');
  });

  it('keeps the line count of a multi-line import and export', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport {\n  value,\n} from './value.js';\nreturn value();\n");
    await writeFile(join(folder, 'value.js'), 'export default\nfunction named() {\n  return named.name;\n}\nexport {\n  named as value,\n};\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), banner: false, write: false });
    const lines = result.script.split('\n');

    assert.equal(lines.length, 1 + 2 + 7 + 1 + 1 + 4 + 1);
    assert.equal((await runBuiltScript(result.script, {})).value, 'named');
  });
});

describe('build of text files, JSON files and parts', () => {
  it('imports a text file as its exact content, with each of its lines on a line of the built script', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const prompt = "Review `this` change.\nKeep ${literal} and \\n as written.\nimport { nothing } from './nowhere.js';\n// @include ./part.js\nNo line break at the end";
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport prompt from './prompt.md';\nimport again from './prompt.md';\nreturn [prompt, again];\n");
    await writeFile(join(folder, 'prompt.md'), prompt);

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const builtLines = result.script.split('\n');
    const firstLine = builtLines.indexOf('// prompt.md') + 2;

    assert.deepEqual(result.findings, []);
    assert.deepEqual((await runBuiltScript(result.script, {})).value, [prompt, prompt]);
    assert.equal(result.script.split('// prompt.md\n').length, 2);
    assert.equal(builtLines[firstLine], 'Review \\`this\\` change.');
    assert.equal(builtLines[firstLine + 2], "import { nothing } from './nowhere.js';");
    assert.equal(builtLines[firstLine + 4], 'No line break at the end`;');
  });

  it('drops a byte order mark and reads CRLF as LF in a text file, and keeps a lone CR', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport notes from './notes.txt';\nimport empty from './empty.txt' with { type: 'text' };\nreturn [notes, empty];\n");
    await writeFile(join(folder, 'notes.txt'), '\uFEFFone\r\ntwo\rthree\n');
    await writeFile(join(folder, 'empty.txt'), '');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual((await runBuiltScript(result.script, {})).value, ['one\ntwo\rthree\n', '']);
  });

  it('gives every importer of a JSON file one object, equal to what JSON.parse gives', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const json = '{\n  "name": "review",\n  "limits": [1, 2.5, -3e2],\n  "__proto__": { "own": true },\n  "text": "a`b${c}\\\\d"\n}\n';
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { first } from './first.js';\nimport { second } from './second.js';\nimport settings from './settings.json';\nreturn [first === second, first === settings, settings];\n");
    await writeFile(join(folder, 'first.js'), "import settings from './settings.json';\nexport const first = settings;\n");
    await writeFile(join(folder, 'second.js'), "import data from './settings.json' with { type: 'json' };\nexport const second = data;\n");
    await writeFile(join(folder, 'settings.json'), json);

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const [isShared, isEntryShared, settings] = (await runBuiltScript(result.script, {})).value;

    assert.deepEqual(result.findings, []);
    assert.equal(isShared, true);
    assert.equal(isEntryShared, true);
    assert.deepEqual(settings, JSON.parse(json));
    assert.equal(Object.hasOwn(settings, '__proto__'), true);
    assert.equal(result.script.split('// settings.json\n').length, 2);
    assert.ok(result.script.indexOf('// settings.json') < result.script.indexOf('// first.js'));
  });

  it('builds an entry of meta and directives over parts cut at statement boundaries to the original bytes', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const original = [
      'export const meta = {',
      "  name: 'cut',",
      "  description: 'd',",
      '};',
      '',
      'const steps = [];',
      'function step(name) { steps.push(name); return name }',
      '',
      "const prompt = `First line.",
      '// @include ./not-a-part.js',
      'Last line.`',
      "step('one')",
      ';[2, 3].forEach((n) => step(n))',
      'if (args.stop) return steps;',
      'const done = await agent(prompt);',
      'return [steps, done, prompt];',
    ].join('\n');
    const program = parse(original, PARSE_OPTIONS);
    const lineStarts = program.body.map((statement) => original.slice(0, statement.start).split('\n').length - 1);
    const lines = original.split('\n');
    const metaLineCount = lineStarts[1];
    const cuts = [metaLineCount, lineStarts[2], lineStarts[4], lineStarts[6], lines.length];
    const directives = [];
    for (let index = 0; index < cuts.length - 1; index += 1) {
      await writeFile(join(folder, `part-${index + 1}.js`), lines.slice(cuts[index], cuts[index + 1]).join('\r\n'));
      directives.push(`// @include ./part-${index + 1}.js`);
    }
    await writeFile(join(folder, 'entry.js'), `\uFEFF${[...lines.slice(0, metaLineCount), ...directives].join('\r\n')}`);

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), banner: false });
    const written = await readFile(join(folder, 'out.js'), 'utf8');

    assert.deepEqual(result.findings, []);
    assert.equal(written, `${original}\n`);
    assert.deepEqual(result.sources.map((file) => file.split('/').at(-1)), ['entry.js', 'part-1.js', 'part-2.js', 'part-3.js', 'part-4.js']);
    assert.deepEqual((await runBuiltScript(written, { stop: true })).value, ['one', 2, 3]);
  });

  it('puts each part line byte for byte in the built script, and lists every text file, JSON file and part', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await mkdir(join(folder, 'parts'));
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { label } from './label.js';\n// @include parts/setup.js\nreturn [label, notes, count];\n");
    await writeFile(join(folder, 'label.js'), "import settings from './settings.json';\nexport const label = settings.label;\n");
    await writeFile(join(folder, 'settings.json'), '{ "label": "L" }\n');
    await writeFile(join(folder, 'parts', 'setup.js'), "  const notes = (await readNotes());\n\tconst count = 2; // a comment\nasync function readNotes() { return 'N'; }\n");

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const partLines = ['  const notes = (await readNotes());', '\tconst count = 2; // a comment', "async function readNotes() { return 'N'; }"];
    const builtLines = result.script.split('\n');
    const partStart = builtLines.indexOf(partLines[0]);

    assert.deepEqual(result.findings, []);
    assert.deepEqual(builtLines.slice(partStart, partStart + 3), partLines);
    assert.deepEqual((await runBuiltScript(result.script, {})).value, ['L', 'N', 2]);
    assert.deepEqual(result.sources.map((file) => file.split('/').at(-1)), ['entry.js', 'setup.js', 'label.js', 'settings.json']);
  });

  it('reports a finding in a part at the part\'s line, and an entry finding below a part at the entry\'s line', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\n// @include ./part.js\nconst ok = 2;\n');
    await writeFile(join(folder, 'part.js'), 'log(1);\nconst ok = 1;\n');
    await writeFile(join(folder, 'clean.js'), "export const meta = { name: 'p', description: 'd' };\n// @include ./clean-part.js\nconst __dwfb_entry = 1;\nimport './missing.js';\n");
    await writeFile(join(folder, 'clean-part.js'), 'const ok = import.meta;\nconst __dwfb_part = 2;\n');

    const redeclared = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const result = await build({ entry: join(folder, 'clean.js'), out: join(folder, 'out.js'), write: false });
    const listFindings = (findings) => findings.map((finding) => `${finding.rule} ${finding.file.split('/').at(-1)}:${finding.line}:${finding.column}`);

    assert.deepEqual(listFindings(redeclared.findings), ['syntax-error entry.js:3:7']);
    assert.deepEqual(listFindings(result.findings), [
      'reserved-name clean.js:3:7',
      'import-not-found clean.js:4:8',
      'import-meta clean-part.js:1:12',
      'reserved-name clean-part.js:2:7',
    ]);
  });

  it('reports source-too-deep in a part at the deep code\'s line in the part', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\n// @include ./part.js\nreturn v;\n');
    await writeFile(join(folder, 'part.js'), `const a = { b: 1 };\nconst v = typeof a${'.b'.repeat(20000)};\n`);

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map((finding) => `${finding.rule} ${finding.file.split('/').at(-1)}:${finding.line}:${finding.column}`), ['source-too-deep part.js:2:18']);
  });

  it('reports source-too-deep at line 1, column 1 of the entry for a script V8 cannot compile, with check and validate on or off', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    await writeCompileOverflowEntry(entry);
    const entryPath = formatForwardSlashes(relative(await realpath(process.cwd()), await realpath(entry)));

    const result = await build({ entry, out });
    const checkResult = await build({ entry, out, check: true });
    const unvalidatedResult = await build({ entry, out, validate: false });

    assert.deepEqual(checkResult, result);
    assert.deepEqual(unvalidatedResult, result);
    assert.deepEqual(result, {
      ok: false,
      status: 'failed',
      script: null,
      sources: [entryPath],
      findings: [{
        rule: 'source-too-deep',
        message: 'The built script nests code deeper than the build can read',
        fix: FIXES['source-too-deep'],
        file: entryPath,
        line: 1,
        column: 1,
      }],
    });
    assert.ok(!(await readdir(folder)).includes('out.js'));
  });

  it('reports an import that reads a text file of this build as a module', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport source from './a.js' with { type: 'text' };\nimport { a } from './a.js';\nreturn [a, source];\n");
    await writeFile(join(folder, 'a.js'), 'export const a = 1;\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map((finding) => `${finding.rule} ${finding.line} ${finding.message}`), [
      'import-kind-conflict 3 The specifier "./a.js" names a text file of this build, which this import reads as a module',
    ]);
  });

  it('builds an entry that imports only text files and declares Object, Symbol and JSON', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport prompt from './prompt.md';\nconst Object = 1;\nclass Symbol {}\nconst JSON = 2;\nreturn [prompt, Object, JSON];\n");
    await writeFile(join(folder, 'prompt.md'), 'p');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings, []);
    assert.deepEqual((await runBuiltScript(result.script, {})).value, ['p', 1, 2]);
  });

  it('reports include-not-found for a folder, an empty path and a NUL, and refuses an out that is a part', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await mkdir(join(folder, 'folder.js'));
    await writeFile(join(folder, 'part.js'), 'log(1);\n');
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\n// @include ./folder.js\n// @include\n// @include ./a\0b.js\n');
    await writeFile(join(folder, 'with-part.js'), 'export const meta = { name: "p", description: "d" };\n// @include ./part.js\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map((finding) => `${finding.rule} ${finding.line} ${finding.message}`), [
      'include-not-found 2 The path "./folder.js" names a folder',
      'include-not-found 3 The // @include directive names no path',
      'include-not-found 4 The path "./a\\u0000b.js" holds a NUL character',
    ]);
    await assert.rejects(build({ entry: join(folder, 'with-part.js'), out: join(folder, 'part.js') }), (error) => error.name === 'UsageError' && /is a source/.test(error.message));
  });
});

describe('build edge forms', () => {
  it('exports string names, __proto__ and an anonymous default function declaration', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(
      join(folder, 'entry.js'),
      "export const meta = { name: 'p', description: 'd' };\nimport anonymous, { 'two words' as spaced, __proto__ as proto } from './names.js';\nreturn [anonymous(), anonymous.name, spaced, proto];\n",
    );
    await writeFile(join(folder, 'names.js'), "const value = 'v';\nexport { value as 'two words', value as __proto__ };\nexport default function () { return 'f'; }\n(0);\n");

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual((await runBuiltScript(result.script, {})).value, ['f', 'default', 'v', 'v']);
  });

  it('binds an import of the string export name "*" to that export, and a namespace import to the namespace', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { '*' as star } from './star.js';\nimport * as all from './star.js';\nreturn [star, Object.keys(all)];\n");
    await writeFile(join(folder, 'star.js'), "const a = 1;\nexport { a as '*' };\nexport const other = 2;\n");

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings, []);
    assert.deepEqual((await runBuiltScript(result.script, {})).value, [1, ['*', 'other']]);
  });

  it('exports a parenthesized default value, and keeps a parenthesized class expression out of the module scope', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(
      join(folder, 'entry.js'),
      "export const meta = { name: 'p', description: 'd' };\nimport object from './object.js';\nimport run from './run.js';\nimport Exported, { isBound } from './named.js';\nimport three from './three.js';\nreturn [object.a, run(), run.name, Exported.name, isBound, three];\n",
    );
    await writeFile(join(folder, 'object.js'), 'export default ({ a: 1 });\n');
    await writeFile(join(folder, 'run.js'), 'export default (function () { return 2; });\n');
    await writeFile(join(folder, 'named.js'), "export default (class Named {});\nexport const isBound = typeof Named !== 'undefined';\n");
    await writeFile(join(folder, 'three.js'), 'export /* default */ default (\n  3\n)\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings, []);
    assert.deepEqual((await runBuiltScript(result.script, {})).value, [1, 2, 'default', 'Named', false, 3]);
  });

  it('keeps apart the statements around a removed import or export list, in code with no semicolons', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(
      join(folder, 'entry.js'),
      [
        'export const meta = { name: "p", description: "d" };',
        'const calls = [];',
        'const run = (value) => { calls.push(value); return run; };',
        "const f = () => 'f'",
        "run('a')",
        "import { g, items } from './lib.js'",
        ';[1].forEach(run)',
        "run('b')",
        "import './side.js';",
        '(f)',
        "const h = () => 'h'",
        "import './side.js'",
        '(h)',
        'return [calls, f(), h(), g(), items];',
        '',
      ].join('\n'),
    );
    await writeFile(
      join(folder, 'lib.js'),
      "export const items = []\nconst g = function () { return 'g' }\nexport { g }\n(function () { items.push('iife') })()\nexport { items as list }\n;[2].forEach((item) => items.push(item))\n",
    );
    await writeFile(join(folder, 'side.js'), "log('side')\n");

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const { value, logLines } = await runBuiltScript(result.script, {});

    assert.deepEqual(result.findings, []);
    assert.deepEqual(value, [['a', 1, 'b'], 'f', 'h', 'g', ['iife', 2]]);
    assert.deepEqual(logLines, ['side']);
    assert.ok(result.script.split('\n').includes(';[1].forEach(run)'));
  });

  it('reports a block comment that opens on the meta line and ends on a later line', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' }; /* note\n */\nimport { a } from './a.js';\nreturn a;\n");
    await writeFile(join(folder, 'a.js'), 'export const a = 1;\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map((finding) => [finding.rule, finding.line, finding.column]), [['meta-not-alone', 1, 54]]);
  });

  it('escapes a line terminator in a module path inside its comment line', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { a } from './a\\u2028b.js';\nreturn a;\n");
    await writeFile(join(folder, 'a\u2028b.js'), 'export const a = 1;\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.ok(result.script.includes('// a\\u2028b.js\n'));
    assert.equal((await runBuiltScript(result.script, {})).value, 1);
  });

  it('reports a module that starts with a #! line, which cannot sit inside a script', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport './tool.js';\n");
    await writeFile(join(folder, 'tool.js'), '#!/usr/bin/env node\nlog(1);\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map((finding) => [finding.rule, finding.line, finding.column]), [['syntax-error', 1, 1]]);
  });

  it('freezes and tags a module namespace when the module declares its own Object and Symbol, and refuses an entry that does', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport * as shadow from './shadow.js';\nreturn [Object.isFrozen(shadow), shadow.keys, Object.prototype.toString.call(shadow)];\n");
    await writeFile(join(folder, 'shadow.js'), 'const Object = { freeze: () => null, defineProperty: () => null };\nconst Symbol = {};\nexport const keys = Object.freeze();\n');
    await writeFile(join(folder, 'shadowing-entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport './shadow.js';\nif (true) { var Object = 1; }\nfunction Symbol() {}\n");

    const built = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const refused = await build({ entry: join(folder, 'shadowing-entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual((await runBuiltScript(built.script, {})).value, [true, null, '[object Module]']);
    assert.deepEqual(refused.findings.map((finding) => [finding.rule, finding.line]), [['reserved-name', 3], ['reserved-name', 4]]);
  });

  it('gives a namespace import the toStringTag and the own keys of an ES module namespace', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(
      join(folder, 'entry.js'),
      "export const meta = { name: 'p', description: 'd' };\nimport * as values from './values.mjs';\nreturn [Object.prototype.toString.call(values), Object.getOwnPropertyDescriptor(values, Symbol.toStringTag), Reflect.ownKeys(values)];\n",
    );
    await writeFile(join(folder, 'values.mjs'), 'export const b = 2;\nexport const a = 1;\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const namespace = await import(pathToFileURL(join(folder, 'values.mjs')).href);

    assert.deepEqual((await runBuiltScript(result.script, {})).value, [
      Object.prototype.toString.call(namespace),
      Object.getOwnPropertyDescriptor(namespace, Symbol.toStringTag),
      Reflect.ownKeys(namespace),
    ]);
  });

  it('allows code on the meta line of an entry that imports nothing', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" }; const value = 2;\nreturn value;\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.equal((await runBuiltScript(result.script, {})).value, 2);
  });

  it('reports a template literal that spans the meta line break of an entry with no import, unless the banner is off', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const text = 'export const meta = { name: "p", description: "d" }; const p = `one\ntwo`;\nreturn p;\n';
    await writeFile(join(folder, 'entry.js'), text);

    const withBanner = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const withoutBanner = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), banner: false, write: false });

    assert.deepEqual(withBanner.findings.map((finding) => [finding.rule, finding.line, finding.column]), [['meta-not-alone', 1, 65]]);
    assert.equal(withoutBanner.script, text);
  });

  it('reports an import of a folder, of a path with an encoded slash, and of the entry', async () => {
    // Only the expected cycle takes the real path, since the cycle names each module by its real path and the
    // input keeps the spelling of the temporary folder.
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const realFolder = await realpath(folder);
    await mkdir(join(folder, 'folder.js'));
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport './folder.js';\nimport './a%2Fb.js';\nimport './back.js';\n");
    await writeFile(join(folder, 'back.js'), "import './entry.js';\n");

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const found = result.findings.map((finding) => `${finding.rule} ${finding.message}`);

    assert.deepEqual(found, [
      'import-not-found The specifier "./folder.js" names a folder',
      'import-not-found The specifier "./a%2Fb.js" names no file path',
      `import-cycle Modules import each other in a cycle: ${formatForwardSlashes(relative(process.cwd(), join(realFolder, 'entry.js')))} -> ${formatForwardSlashes(relative(process.cwd(), join(realFolder, 'back.js')))} -> ${formatForwardSlashes(relative(process.cwd(), join(realFolder, 'entry.js')))}`,
    ]);
  });
});

describe('build output and usage errors', () => {
  it('leaves an earlier built script in place when the build has a finding', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js') });
    const earlier = await readFile(join(folder, 'out.js'), 'utf8');

    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport x from 'package';\n");
    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js') });

    assert.equal(result.ok, false);
    assert.equal(await readFile(join(folder, 'out.js'), 'utf8'), earlier);
    assert.deepEqual((await readdir(folder)).sort(), ['entry.js', 'out.js']);
  });

  it('creates the folder of out and leaves no temporary file', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');

    await build({ entry: join(folder, 'entry.js'), out: join(folder, 'dist', 'nested', 'out.js') });

    assert.deepEqual(await readdir(join(folder, 'dist', 'nested')), ['out.js']);
  });

  it('writes nothing with write: false', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'dist', 'out.js'), write: false });

    assert.equal(result.ok, true);
    assert.deepEqual(await readdir(folder), ['entry.js']);
  });

  it('refuses to write over an existing file at out that is no built script, keeps its bytes, and replaces a built script', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    const notes = '# Notes\n\nWritten by hand.\n';
    await writeFile(entry, 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');

    const missing = await build({ entry, out });
    await writeFile(entry, 'export const meta = { name: "p", description: "d" };\nreturn 2;\n');
    const replaced = await build({ entry, out });
    await writeFile(out, notes);

    assert.equal(missing.status, 'written');
    assert.equal(replaced.status, 'written');
    await assert.rejects(build({ entry, out }), {
      name: 'UsageError',
      message: `The out file ${out} exists and is no script that dwfb build wrote with a banner, so remove the file or name another one`,
    });
    assert.equal(await readFile(out, 'utf8'), notes);
  });

  it('gives the result of a build with write: false or check on a hand-written file at out, and writes nothing', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    const notes = '# Notes\n';
    await writeFile(entry, 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    await writeFile(out, notes);

    const built = await build({ entry, out, write: false });
    const checked = await build({ entry, out, check: true });

    assert.deepEqual({ ok: built.ok, status: built.status }, { ok: true, status: 'built' });
    assert.deepEqual({ ok: checked.ok, status: checked.status, firstDifference: checked.firstDifference }, { ok: false, status: 'stale', firstDifference: { line: 1, file: built.sources[0], sourceLine: 1 } });
    assert.equal(await readFile(out, 'utf8'), notes);
  });

  it('refuses a hand-written file at out before the findings of a build', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const out = join(folder, 'out.js');
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport x from 'package';\n");
    await writeFile(out, '# Notes\n');

    await assert.rejects(build({ entry: join(folder, 'entry.js'), out }), { name: 'UsageError', message: /^The out file .* exists and is no script that dwfb build wrote with a banner,/ });
    assert.equal(await readFile(out, 'utf8'), '# Notes\n');
  });

  it('rejects a missing entry, a missing out, an out that is a source, a folder or inside a file, a path that ends in a separator, . or .., and options of another shape', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await mkdir(join(folder, 'dist'));
    await writeFile(join(folder, 'notes.txt'), 'notes\n');
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { a } from './a.js';\nreturn a;\n");
    await writeFile(join(folder, 'a.js'), 'export const a = 1;\n');
    const entry = join(folder, 'entry.js');
    const isUsageError = (pattern) => (error) => error.name === 'UsageError' && pattern.test(error.message);

    await assert.rejects(build({ entry: join(folder, 'none.js'), out: join(folder, 'out.js') }), isUsageError(/does not exist/));
    await assert.rejects(build({ entry: folder, out: join(folder, 'out.js') }), isUsageError(/is not a file/));
    await assert.rejects(build({ entry }), isUsageError(/needs out/));
    await assert.rejects(build({ entry, out: entry }), isUsageError(/is a source/));
    await assert.rejects(build({ entry, out: join(folder, 'a.js') }), isUsageError(/is a source/));
    await assert.rejects(build({ entry, out: join(folder, 'dist') }), isUsageError(/is not a file/));
    await assert.rejects(build({ entry, out: join(folder, 'dist') + sep }), isUsageError(/names a folder\. Name the built script's file in it$/));
    await assert.rejects(build({ entry, out: join(folder, 'new') + sep }), isUsageError(/names a folder\. Name the built script's file in it$/));
    await assert.rejects(build({ entry, out: `${folder}/new/` }), isUsageError(/names a folder\. Name the built script's file in it$/));
    await assert.rejects(build({ entry: entry + sep, out: join(folder, 'out.js') }), isUsageError(/is not a file$/));
    await assert.rejects(build({ entry, out: `${folder}/new/.` }), isUsageError(/names a folder\. Name the built script's file in it$/));
    await assert.rejects(build({ entry, out: `${folder}/new/deeper/..` }), isUsageError(/names a folder\. Name the built script's file in it$/));
    await assert.rejects(build({ entry: `${entry}/.`, out: join(folder, 'out.js') }), isUsageError(/is not a file$/));
    await assert.rejects(build({ entry, out: join(folder, 'notes.txt', 'out.js') }), isUsageError(/is inside a file/));
    await assert.rejects(build({ entry, out: join(folder, 'notes.txt', 'deeper', 'out.js'), write: false }), isUsageError(/is inside a file/));
    await assert.rejects(build({ entry, out: join(folder, 'out.js'), banner: 'no' }), isUsageError(/banner/));
    await assert.rejects(build(null), isUsageError(/takes an options object/));
    await assert.rejects(build([entry]), isUsageError(/takes an options object/));
    await assert.rejects(build(entry), isUsageError(/takes an options object/));
    await assert.rejects(build({ entry, out: join(folder, 'out.js'), Write: false }), isUsageError(/takes no option Write$/));
    await assert.rejects(build({ entry, out: join(folder, 'out.js'), dryRun: true }), isUsageError(/takes no option dryRun$/));
    assert.deepEqual((await readdir(folder)).sort(), ['a.js', 'dist', 'entry.js', 'notes.txt']);
    assert.equal(await readFile(join(folder, 'a.js'), 'utf8'), 'export const a = 1;\n');
  });

  it('rejects an out on another drive than the entry while the banner is on', async (context) => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    if (hasSameRoot(folder, FIXTURES)) return context.skip('the fixtures sit on the drive of the temporary folder');
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nreturn 1;\n');
    const out = join(FIXTURES, 'never-written.js');

    await assert.rejects(build({ entry: join(folder, 'entry.js'), out, write: false }), (error) => error.name === 'UsageError' && /another drive/.test(error.message));
    assert.equal((await build({ entry: join(folder, 'entry.js'), out, banner: false, write: false })).ok, true);
  });

  it('reports import-not-found for a module that a link places on another drive than the entry', async (context) => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    if (hasSameRoot(folder, FIXTURES)) return context.skip('the fixtures sit on the drive of the temporary folder');
    await symlink(join(FIXTURES, 'modules', 'lib'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport './linked/side-effect.js';\n");

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map((finding) => [finding.rule, finding.line]), [['import-not-found', 2]]);
    assert.match(result.findings[0].message, /another drive than the entry/);
  });

  it('reports include-not-found for a part that a link places on another drive than the entry', async (context) => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    if (hasSameRoot(folder, FIXTURES)) return context.skip('the fixtures sit on the drive of the temporary folder');
    await symlink(join(FIXTURES, 'modules', 'lib'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\n// @include ./linked/side-effect.js\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map((finding) => [finding.rule, finding.line]), [['include-not-found', 2]]);
    assert.match(result.findings[0].message, /another drive than the entry/);
  });

  it('names a module behind a linked folder by its real path in the path comment', async (context) => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await mkdir(join(folder, 'project'));
    await mkdir(join(folder, 'shared'));
    await writeFile(join(folder, 'shared', 'm.js'), 'export const m = 1;\n');
    await writeFile(join(folder, 'project', 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { m } from './lib/m.js';\nreturn m;\n");
    try {
      await symlink(join(folder, 'shared'), join(folder, 'project', 'lib'), 'junction');
    } catch (error) {
      return context.skip(`the test process cannot create a link: ${error.code}`);
    }

    const result = await build({ entry: join(folder, 'project', 'entry.js'), out: join(folder, 'project', 'out.js'), write: false });

    assert.ok(result.script.split('\n').includes('// ../shared/m.js'));
    assert.equal(result.script.includes('// lib/m.js'), false);
  });

  it('evaluates a module that two different specifiers reach once', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await mkdir(join(folder, 'lib'));
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { count } from './lib/count.js';\nimport { again } from './lib/../lib/again.js';\nreturn [count, again];\n");
    await writeFile(join(folder, 'lib', 'count.js'), "log('count');\nexport const count = 1;\n");
    await writeFile(join(folder, 'lib', 'again.js'), "import { count } from '../lib/count.js';\nexport const again = count;\n");

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });
    const { value, logLines } = await runBuiltScript(result.script, {});

    assert.deepEqual(value, [1, 1]);
    assert.deepEqual(logLines, ['count']);
    assert.equal(result.sources.length, 3);
  });

  it('reports entry-export for an empty export list in the entry instead of a script that does not compile', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), 'export const meta = { name: "p", description: "d" };\nexport {};\nreturn 1;\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map((finding) => [finding.rule, finding.line]), [['entry-export', 2]]);
  });
});

/**
 * @param {Record<string, string>} files The files by name, with an `entry.js` whose meta statement the build adds.
 * @returns {Promise<{ folder: string, result: import('../src/build.js').BuildResult }>}
 */
async function buildFiles(files) {
  const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(folder, name), name === 'entry.js' ? `export const meta = { name: 'p', description: 'd' };\n${text}` : text);
  }
  const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), banner: false, write: false });
  assert.deepEqual(result.findings, []);
  return { folder, result };
}

describe('build of unused declarations', () => {
  it('leaves out each unused declaration and its key in every module, also one that only another module imports, and keeps each line', async () => {
    const { result } = await buildFiles({
      'entry.js': "import { useX } from './m2.js';\nreturn useX();\n",
      'm2.js': "import { x } from './m.js';\nexport const useX = () => x;\nexport function unusedInM2() {}\n",
      'm.js': "export const x = 1;\nexport function y() { throw new Error('y'); }\n",
    });
    const lines = result.script.split('\n');

    assert.equal(result.script.includes('function y'), false);
    assert.equal(result.script.includes('unusedInM2'), false);
    assert.equal(lines.filter((line) => line.startsWith('return { __proto__: null')).map((line) => line.slice(0, line.indexOf(' };'))).join(' | '), 'return { __proto__: null, x | return { __proto__: null, useX');
    // The meta statement, two scopes of 2 + 2 + 1 and 2 + 3 + 1 lines, the entry's bindings line and the rest of the entry.
    assert.equal(lines.length, 1 + 5 + 6 + 1 + 3);
    assert.equal((await runBuiltScript(result.script, {})).value, 1);
  });

  it('leaves out an unused default export of an expression, with or without its semicolon, and of an anonymous function', async () => {
    const { result } = await buildFiles({
      'entry.js': "import { a } from './a.js';\nimport { b } from './b.js';\nimport { c } from './c.js';\nreturn [a, b, c];\n",
      'a.js': 'export default { a: 1 }\nexport const a = 1;\n',
      'b.js': 'export default [\n  2,\n];\nexport const b = 2;\n',
      'c.js': 'export default function () { return 3; }\n(0);\nexport const c = 3;\n',
    });
    const lines = result.script.split('\n');
    const readBody = (path, count) => lines.slice(lines.indexOf(`// ${path}`) + 2, lines.indexOf(`// ${path}`) + 2 + count);

    assert.equal(result.script.includes('__dwfb_default'), false);
    assert.deepEqual(readBody('a.js', 2), [';', 'const a = 1;']);
    assert.deepEqual(readBody('b.js', 4), ['', '', ';', 'const b = 2;']);
    assert.deepEqual(readBody('c.js', 3), [';', '(0);', 'const c = 3;']);
    assert.deepEqual((await runBuiltScript(result.script, {})).value, [1, 2, 3]);
  });

  it('keeps the closer of an anonymous default export that an unused declaration follows on its line, and drops it with an unused one', async () => {
    const { result } = await buildFiles({
      'entry.js': "import K from './k.js';\nimport make from './f.js';\nimport { d } from './d.js';\nreturn [new K().v, make(), d];\n",
      'k.js': 'export default class { v = 1; }function other() {}\n',
      'f.js': 'export default function () { return 2; }function other() {}\n',
      'd.js': 'export default function () {}function other() {}\nexport const d = 3;\n',
    });
    const lines = result.script.split('\n');
    const readBody = (path, count) => lines.slice(lines.indexOf(`// ${path}`) + 2, lines.indexOf(`// ${path}`) + 2 + count);

    assert.deepEqual(readBody('k.js', 1), ['const __dwfb_default = { default: class { v = 1; } }.default;;']);
    assert.deepEqual(readBody('f.js', 1), ['const __dwfb_default = { default: function () { return 2; } }.default;;']);
    assert.deepEqual(readBody('d.js', 2), [';;', 'const d = 3;']);
    assert.deepEqual((await runBuiltScript(result.script, {})).value, [1, 2, 3]);
  });

  it('keeps each statement that may have an effect, with its key, though no import names it', async () => {
    const keptLines = [
      'function fail() { throw new Error(\'fail\'); }',
      "const logged = log('logged');",
      'const failed = fail();',
      "const started = agent('p', { label: 'early' });",
      "class WithBlock { static { log('static'); } }",
      'const fromArgs = args;',
      'const { fromPattern } = { fromPattern: 1 };',
      'const fromCall = `${String(1)}`;',
      'const fromImport = `${tag}`;',
    ];
    const { result } = await buildFiles({
      'entry.js': "import { used } from './m.js';\nreturn used;\n",
      'm.js': `import { tag } from './tag.js';\nexport const used = 1;\n${keptLines.map((line) => (line.startsWith('function') ? line : `export ${line}`)).join('\n')}\n`,
      'tag.js': "export const tag = 't';\n",
    });
    const lines = result.script.split('\n');

    for (const line of keptLines) assert.ok(lines.includes(line), line);
    assert.ok(lines.some((line) => line.startsWith('return { __proto__: null, WithBlock, failed, fromArgs, fromCall, fromImport, fromPattern, logged, started, used }; ')));
  });

  it('lists a text file and a JSON file that only an unused declaration reads, and keeps their constants', async () => {
    const { result } = await buildFiles({
      'entry.js': "import { used } from './m.js';\nreturn used();\n",
      'm.js': "import prompt from './p.md';\nimport limits from './l.json';\nexport function used() { return 1; }\nexport function other() { return [prompt, limits]; }\n",
      'p.md': 'Review this.\n',
      'l.json': '{ "n": 1 }\n',
    });

    assert.deepEqual(result.sources.map((file) => parsePath(file).base), ['entry.js', 'm.js', 'p.md', 'l.json']);
    assert.ok(result.script.includes('\nReview this.\n'));
    assert.ok(result.script.includes('\n{ "n": 1 }\n'));
    assert.equal(result.script.includes('function other'), false);
  });

  it('leaves out the throw sites, roles and directives of unused declarations, so cover and sweep report none of them', async () => {
    const { folder, result } = await buildFiles({
      'entry.js': "import { used } from './m.js';\nreturn used();\n",
      'm.js': [
        'export function used() { return 1; }',
        "export function other() { throw new Error('other'); }",
        "export async function review() { return agent('p', { label: 'review' }); }",
        '// @unreached no input gives this',
        "export function marked() { throw new Error('marked'); }",
        '// @end-states',
        "export const STATUS = { done: 'done' };",
        'export async function audit() {',
        '  return agent(\'p\', {',
        '    // @dead-agent-end The auditor died',
        "    label: 'audit',",
        '  });',
        '}',
        '',
      ].join('\n'),
    });
    const script = join(folder, 'out.js');
    const scenarios = join(folder, 'scenarios.js');

    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(script, result.script);
    await writeFile(scenarios, "export default [{ name: 's', respond: { '': 'ok' } }];\n");
    const coverage = await cover({ script, scenarios });
    const swept = await sweep({ script, scenarios });

    assert.deepEqual({ ok: coverage.ok, roles: coverage.roles, throwSites: coverage.throwSites, endStates: coverage.endStates, findings: coverage.findings }, { ok: true, roles: [], throwSites: [], endStates: null, findings: [] });
    assert.deepEqual({ ok: swept.ok, roles: swept.roles, findings: swept.findings }, { ok: true, roles: [], findings: [] });
  });

  it('keeps code before a comment after a multi-line unused declaration, so cover still reports a directive there as misplaced', async () => {
    const { folder, result } = await buildFiles({
      'entry.js': "import { check } from './a.js';\ncheck(args.n);\nreturn 1;\n",
      'a.js': 'function helper() {\n  return 1;\n} // @unreached two is never passed\nexport function check(n) { if (n === 2) throw new Error("two"); }\n',
    });
    const script = join(folder, 'out.js');
    const scenarios = join(folder, 'scenarios.js');

    assert.ok(result.script.split('\n').includes('; // @unreached two is never passed'));
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(script, result.script);
    await writeFile(scenarios, "export default [{ name: 'one', args: { n: 1 } }];\n");
    const coverage = await cover({ script, scenarios });

    assert.deepEqual(coverage.findings.map((finding) => finding.rule), ['unreached-misplaced', 'throw-site-unreached']);
  });
});

describe('build of removed imports and export lists', () => {
  const cases = [
    {
      place: 'an import of the entry',
      files: {
        'entry.js': "import {\n  check\n} from './a.js' // @unreached two is never passed\nif (args.n === 2) throw new Error('two');\ncheck();\nreturn 1;\n",
        'a.js': 'export function check() { return 1; }\n',
      },
    },
    {
      place: 'an import of a module',
      files: {
        'entry.js': "import { check } from './a.js';\ncheck(args.n);\nreturn 1;\n",
        'a.js': "import {\n  x\n} from './b.js' // @unreached two is never passed\nexport function check(n) { if (n === 2) throw new Error('two' + x); }\n",
        'b.js': "export const x = 'x';\n",
      },
    },
    {
      place: 'an export list of a module',
      files: {
        'entry.js': "import { check } from './a.js';\ncheck(args.n);\nreturn 1;\n",
        'a.js': "export {\n  check\n} // @unreached two is never passed\nfunction check(n) { if (n === 2) throw new Error('two'); }\n",
      },
    },
  ];

  for (const { place, files } of cases) {
    it(`keeps code before a comment after ${place} on several lines with no ;, so cover still reports a directive there as misplaced`, async () => {
      const { folder, result } = await buildFiles(files);
      const script = join(folder, 'out.js');
      const scenarios = join(folder, 'scenarios.js');

      assert.ok(result.script.split('\n').includes('; // @unreached two is never passed'));
      await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
      await writeFile(script, result.script);
      await writeFile(scenarios, "export default [{ name: 'one', args: { n: 1 } }];\n");
      const coverage = await cover({ script, scenarios });

      assert.deepEqual(coverage.findings.map((finding) => finding.rule), ['unreached-misplaced', 'throw-site-unreached']);
    });
  }
});

describe('build check', () => {
  /**
   * Writes an entry with a part, a module, a text file and a JSON file, builds it, and returns its paths.
   * @returns {Promise<{ folder: string, entry: string, out: string }>}
   */
  async function writeBuiltProject() {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'p', description: 'd' };\nimport { a } from './a.js';\nimport notes from './notes.md';\nimport settings from './settings.json';\n// @include ./part.js\nreturn [a, notes, settings, p];\n");
    await writeFile(join(folder, 'part.js'), 'const p = 1;\nconst q = 2;\n');
    await writeFile(join(folder, 'a.js'), 'export const a = () => b;\nconst b = 2;\n');
    await writeFile(join(folder, 'notes.md'), 'first\nsecond\n');
    await writeFile(join(folder, 'settings.json'), '{ "s": 1 }\n');
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    await build({ entry, out });
    return { folder, entry, out };
  }

  /**
   * @param {string} folder
   * @param {string} name
   * @returns {string} The path as a build reports it.
   */
  function formatPath(folder, name) {
    return formatForwardSlashes(relative(process.cwd(), join(folder, name)));
  }

  it('finds a fresh script and writes nothing', async () => {
    const { folder, entry, out } = await writeBuiltProject();
    const before = await readFile(out);

    const result = await build({ entry, out, check: true });

    assert.equal(result.status, 'fresh');
    assert.equal(result.ok, true);
    assert.equal(result.firstDifference, undefined);
    assert.ok((await readFile(out)).equals(before));
    assert.deepEqual((await readdir(folder)).sort(), ['a.js', 'entry.js', 'notes.md', 'out.js', 'part.js', 'settings.json']);
  });

  it('maps the first differing line to the edited source and line, for each kind of source', async () => {
    const { folder, entry, out } = await writeBuiltProject();
    const realFolder = await realpath(folder);
    const edits = [
      { name: 'part.js', text: 'const p = 1;\nconst q = 3;\n', sourceLine: 2 },
      { name: 'a.js', text: 'export const a = () => b;\nconst b = 3;\n', sourceLine: 2 },
      { name: 'notes.md', text: 'first\nsecond line\n', sourceLine: 2 },
      { name: 'settings.json', text: '{ "s": 2 }\n', sourceLine: 1 },
      { name: 'entry.js', text: "export const meta = { name: 'x', description: 'd' };\nimport { a } from './a.js';\nimport notes from './notes.md';\nimport settings from './settings.json';\n// @include ./part.js\nreturn [a, notes, settings, p];\n", sourceLine: 1 },
    ];

    for (const { name, text, sourceLine } of edits) {
      const original = await readFile(join(folder, name), 'utf8');
      await writeFile(join(folder, name), text);
      const result = await build({ entry, out, check: true });
      const builtLines = result.script.split('\n');
      await writeFile(join(folder, name), original);

      assert.equal(result.status, 'stale', name);
      assert.equal(result.ok, false, name);
      assert.deepEqual(result.firstDifference, { line: builtLines.indexOf(text.split('\n')[sourceLine - 1]) + 1, file: formatPath(realFolder, name), sourceLine }, name);
    }
  });

  it('gives no source line for a line the build adds, and the source of its constant or scope', async () => {
    const { folder, entry, out } = await writeBuiltProject();
    const realFolder = await realpath(folder);
    const script = await readFile(out, 'utf8');
    const lines = script.split('\n');
    const scopeLine = lines.findIndex((line) => line.startsWith('return { __proto__: null'));
    const bannerLine = lines.findIndex((line) => line.startsWith('// Built by dynamic-workflow-bundler'));

    await writeFile(out, lines.map((line, index) => (index === scopeLine ? `${line} ` : line)).join('\n'));
    const scopeResult = await build({ entry, out, check: true });
    await writeFile(out, lines.map((line, index) => (index === bannerLine ? `${line} ` : line)).join('\n'));
    const bannerResult = await build({ entry, out, check: true });

    assert.deepEqual(scopeResult.firstDifference, { line: scopeLine + 1, file: formatPath(realFolder, 'a.js'), sourceLine: null });
    assert.deepEqual(bannerResult.firstDifference, { line: bannerLine + 1, file: null, sourceLine: null });
  });

  it('finds a script with other line endings, extra lines or a missing last byte stale, the built script fresh, and a missing script missing', async () => {
    const { folder, entry, out } = await writeBuiltProject();
    const script = await readFile(out, 'utf8');
    const lastLine = script.split('\n').length;

    await writeFile(out, script.replaceAll('\n', '\r\n'));
    const crlf = await build({ entry, out, check: true });
    await writeFile(out, `${script}// more\n`);
    const longer = await build({ entry, out, check: true });
    await writeFile(out, `${script}${'x'.repeat(READ_BYTE_LIMIT)}`);
    const muchLonger = await build({ entry, out, check: true });
    await writeFile(out, script.slice(0, -1));
    const shorter = await build({ entry, out, check: true });
    await writeFile(out, script);
    const fresh = await build({ entry, out, check: true });
    await rm(out);
    const missing = await build({ entry, out, check: true });

    assert.equal(crlf.firstDifference.line, 1);
    assert.deepEqual(longer.firstDifference, { line: lastLine, file: formatPath(await realpath(folder), 'entry.js'), sourceLine: 7 });
    assert.deepEqual(muchLonger.firstDifference, longer.firstDifference);
    assert.equal(shorter.firstDifference.line, lastLine - 1);
    assert.equal(fresh.status, 'fresh');
    assert.deepEqual({ ok: missing.ok, status: missing.status, firstDifference: missing.firstDifference }, { ok: false, status: 'missing', firstDifference: undefined });
    assert.equal(crlf.ok, false);
    assert.equal((await readdir(folder)).includes('out.js'), false);
  });

  it('gives failed for a source with a finding, written or built otherwise', async () => {
    const { folder, entry, out } = await writeBuiltProject();

    assert.equal((await build({ entry, out })).status, 'written');
    assert.equal((await build({ entry, out, write: false })).status, 'built');
    await writeFile(join(folder, 'a.js'), 'export let a = 1;\n');
    assert.equal((await build({ entry, out, check: true })).status, 'failed');
    assert.equal((await build({ entry, out })).status, 'failed');
  });

  it('rejects check that is not a boolean, and check with write: true', async () => {
    const { entry, out } = await writeBuiltProject();
    const isUsageError = (pattern) => (error) => error.name === 'UsageError' && pattern.test(error.message);

    await assert.rejects(build({ entry, out, check: 'yes' }), isUsageError(/^build\(\) takes check as a boolean$/));
    await assert.rejects(build({ entry, out, check: true, write: true }), isUsageError(/^build\(\) writes nothing with check, so it takes no write: true$/));
    assert.equal((await build({ entry, out, check: true, write: false })).status, 'fresh');
  });
});

describe('build contract check', () => {
  const META = "export const meta = { name: 'p', description: 'd' };\n";
  const EARLIER_SCRIPT = `${META}${BANNER_START}entry.js${BANNER_END}\nreturn 0;\n`;

  /**
   * @param {string} folder
   * @param {string} name
   * @returns {Promise<string>} The path as a build reports it.
   */
  async function formatBuildPath(folder, name) {
    return formatForwardSlashes(relative(await realpath(process.cwd()), await realpath(join(folder, name))));
  }

  it('reports the clock in a module, the random source in a part and an undefined name in the entry at their source positions, and leaves the earlier script in place', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    await writeFile(entry, `${META}import { stamp } from './clock.js';\n// @include ./part.js\nconst loaded = require('x');\nreturn [stamp(), pick, loaded];\n`);
    await writeFile(join(folder, 'clock.js'), 'export function stamp() {\n  return Date.now();\n}\n');
    await writeFile(join(folder, 'part.js'), 'const first = 1;\nconst pick = Math.random();\n');
    await writeFile(out, EARLIER_SCRIPT);

    const result = await build({ entry, out });
    const filesAfterFailure = (await readdir(folder)).sort();
    const outAfterFailure = await readFile(out, 'utf8');
    const unvalidated = await build({ entry, out, validate: false });

    assert.deepEqual(filesAfterFailure, ['clock.js', 'entry.js', 'out.js', 'part.js']);
    assert.equal(outAfterFailure, EARLIER_SCRIPT);

    assert.deepEqual(result, {
      ok: false,
      status: 'failed',
      script: null,
      sources: [await formatBuildPath(folder, 'entry.js'), await formatBuildPath(folder, 'part.js'), await formatBuildPath(folder, 'clock.js')],
      findings: [
        {
          rule: 'global-undefined',
          message: 'The script reads require, which the runtime does not define',
          fix: FIXES['global-undefined'].default,
          file: await formatBuildPath(folder, 'entry.js'),
          line: 4,
          column: 16,
        },
        {
          rule: 'random-unavailable',
          message: 'The script uses Math.random, which throws in the runtime when called',
          fix: FIXES['random-unavailable'],
          file: await formatBuildPath(folder, 'part.js'),
          line: 2,
          column: 14,
        },
        {
          rule: 'clock-unavailable',
          message: 'The script uses Date.now, which throws in the runtime when called',
          fix: FIXES['clock-unavailable'],
          file: await formatBuildPath(folder, 'clock.js'),
          line: 2,
          column: 10,
        },
      ],
    });
    assert.equal(unvalidated.status, 'written');
    assert.equal(await readFile(out, 'utf8'), unvalidated.script);
  });

  it('reports meta-name-invalid at the opening brace of a meta object with no name', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta =\n  { description: 'd' };\nreturn 1;\n");

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.deepEqual(result.findings.map(({ rule, file, line, column }) => ({ rule, file, line, column })), [
      { rule: 'meta-name-invalid', file: await formatBuildPath(folder, 'entry.js'), line: 2, column: 3 },
    ]);
  });

  it('reports global-undefined in a module whose scope reads a name that the entry writes on globalThis later', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), "export const meta = { name: 'a', description: 'b' };\nimport { a } from './m.js';\nglobalThis.late = a;\n");
    await writeFile(join(folder, 'm.js'), 'export const a = late;\n');

    const result = await build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), write: false });

    assert.equal(result.status, 'failed');
    assert.deepEqual(result.findings.map(({ rule, file, line, column }) => ({ rule, file, line, column })), [
      { rule: 'global-undefined', file: await formatBuildPath(folder, 'm.js'), line: 1, column: 18 },
    ]);
  });

  it('reports schema-api-refused at the keyword of a schema that the entry imports from a module, writes nothing, and builds with validate: false', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    await writeFile(entry, `${META}import { REVIEW_SCHEMA } from './schemas.js';\nreturn await agent('p', { label: 'review', schema: REVIEW_SCHEMA });\n`);
    await writeFile(join(folder, 'schemas.js'), "export const REVIEW_SCHEMA = { type: 'object', anyOf: [{ required: ['a'] }] };\n");

    const result = await build({ entry, out });
    const filesAfterFailure = (await readdir(folder)).sort();
    const unvalidated = await build({ entry, out, write: false, validate: false });

    assert.deepEqual(filesAfterFailure, ['entry.js', 'schemas.js']);
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.findings.map(({ rule, file, line, column }) => ({ rule, file, line, column })), [
      { rule: 'schema-api-refused', file: await formatBuildPath(folder, 'schemas.js'), line: 1, column: 48 },
    ]);
    assert.equal(unvalidated.status, 'built');
  });

  it('builds a script of SCRIPT_BYTE_LIMIT bytes, reports script-too-large on the entry for one byte more, and every other finding beside it', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    const requireEntry = join(folder, 'require-entry.js');
    await writeFile(entry, `${META}import notes from './notes.txt';\nreturn notes;\n`);
    await writeFile(requireEntry, `${META}import notes from './notes.txt';\nconst loaded = require('x');\nreturn [notes, loaded];\n`);
    await writeFile(join(folder, 'notes.txt'), '');
    const emptyScript = (await build({ entry, out, write: false })).script;
    const emptyRequireScript = (await build({ entry: requireEntry, out, write: false, validate: false })).script;
    const entryPath = await formatBuildPath(folder, 'entry.js');
    const requireEntryPath = await formatBuildPath(folder, 'require-entry.js');
    const sizeMessage = `The built script is ${SCRIPT_BYTE_LIMIT + 1} bytes, which is more than the ${SCRIPT_BYTE_LIMIT} bytes the runtime reads`;

    await writeFile(join(folder, 'notes.txt'), 'a'.repeat(SCRIPT_BYTE_LIMIT - Buffer.byteLength(emptyScript)));
    const limitResult = await build({ entry, out, write: false });
    await writeFile(join(folder, 'notes.txt'), 'a'.repeat(SCRIPT_BYTE_LIMIT - Buffer.byteLength(emptyScript) + 1));
    const largeResult = await build({ entry, out, write: false });
    const unvalidatedLargeResult = await build({ entry, out, write: false, validate: false });
    await writeFile(join(folder, 'notes.txt'), 'a'.repeat(SCRIPT_BYTE_LIMIT - Buffer.byteLength(emptyRequireScript) + 1));
    const requireResult = await build({ entry: requireEntry, out, write: false });

    assert.equal(Buffer.byteLength(limitResult.script), SCRIPT_BYTE_LIMIT);
    assert.equal(limitResult.status, 'built');
    assert.deepEqual(largeResult.findings, [{ rule: 'script-too-large', message: sizeMessage, fix: FIXES['script-too-large'], file: entryPath, line: 1, column: 1 }]);
    assert.equal(unvalidatedLargeResult.status, 'built');
    assert.deepEqual(requireResult.findings.map(({ rule, file, line, column }) => ({ rule, file, line, column })), [
      { rule: 'script-too-large', file: requireEntryPath, line: 1, column: 1 },
      { rule: 'global-undefined', file: requireEntryPath, line: 3, column: 16 },
    ]);
    assert.equal(requireResult.findings[0].message, sizeMessage);
  });

  it('reports runtime-reserved-name at an import alias in its source, with validate on or off', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    await writeFile(entry, `${META}import { a as __wRg$x } from './m.js';\n`);
    await writeFile(join(folder, 'm.js'), 'export const a = 1;\n');

    const results = [await build({ entry, out: join(folder, 'out.js'), write: false }), await build({ entry, out: join(folder, 'out.js'), write: false, validate: false })];

    for (const result of results) {
      assert.deepEqual(result.findings, [{
        rule: 'runtime-reserved-name',
        message: 'The name __wRg$x starts with __wRg$',
        fix: FIXES['runtime-reserved-name'],
        file: await formatBuildPath(folder, 'entry.js'),
        line: 2,
        column: 15,
      }]);
    }
  });

  it('checks the built script before the comparison of check, and compares with validate: false', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    const entry = join(folder, 'entry.js');
    const out = join(folder, 'out.js');
    await writeFile(entry, `${META}return Date.now();\n`);
    await build({ entry, out, validate: false });

    const checked = await build({ entry, out, check: true });
    const compared = await build({ entry, out, check: true, validate: false });

    assert.deepEqual({ status: checked.status, rules: checked.findings.map((finding) => finding.rule), firstDifference: checked.firstDifference }, { status: 'failed', rules: ['clock-unavailable'], firstDifference: undefined });
    assert.equal(compared.status, 'fresh');
  });

  it('rejects validate that is not a boolean', async () => {
    const folder = await makeTemporaryFolder(BUILD_FOLDER_PREFIX);
    await writeFile(join(folder, 'entry.js'), `${META}return 1;\n`);

    await assert.rejects(build({ entry: join(folder, 'entry.js'), out: join(folder, 'out.js'), validate: 'no' }), (error) => error.name === 'UsageError' && error.message === 'build() takes validate as a boolean');
  });

  it('throws a defect of the tool for a contract finding on a line the build adds', () => {
    const finding = { rule: 'runtime-reserved-name', message: 'The script names __wRg$x, which starts with __wRg$', fix: FIXES['runtime-reserved-name'], file: '', line: 3, column: 9 };

    assert.throws(
      () => placeContractFinding(finding, { file: '/work/entry.js', line: null, column: null, text: null }),
      (error) => error.name === 'Error'
        && error.message === 'The built script breaks the rule runtime-reserved-name at line 3, column 9, on a line the build adds, which is a defect in dynamic-workflow-bundler. Build with --no-validate, or validate: false, until it is fixed',
    );
    assert.deepEqual(placeContractFinding(finding, { file: '/work/entry.js', line: 2, column: 15, text: 'x' }), { ...finding, file: '/work/entry.js', line: 2, column: 15 });
  });

  it('places a source-too-deep finding from the parser at line 1, column 1 of the source file that holds the code', () => {
    const parserFinding = { rule: 'source-too-deep', message: 'The script nests code deeper than the parser can read', fix: FIXES['source-too-deep'], file: '', line: 9, column: 2847 };
    const treeFinding = { ...parserFinding, message: 'The script nests code deeper than dwfb can read' };
    const position = { file: '/work/m.js', line: 2, column: 2840, text: 'x' };

    assert.deepEqual(placeContractFinding(parserFinding, position), { ...parserFinding, file: '/work/m.js', line: 1, column: 1 });
    assert.deepEqual(placeContractFinding(treeFinding, position), { ...treeFinding, file: '/work/m.js', line: 2, column: 2840 });
  });
});

describe('compileBuiltScript', () => {
  it('reports a built script that does not compile as a defect of the tool, with the syntax error as its cause', () => {
    const meta = 'export const meta = { name: "p", description: "d" };';

    assert.equal(compileBuiltScript(`${meta}\nreturn 1;`, meta.length, '/work/entry.js'), null);
    assert.throws(
      () => compileBuiltScript(`${meta}\nexport {};`, meta.length, '/work/entry.js'),
      (error) => /^The built script does not compile, which is a defect in dynamic-workflow-bundler\. /.test(error.message) && error.cause instanceof SyntaxError,
    );
  });

  it('reports source-too-deep at line 1, column 1 of the entry when the compile overflows the stack, and throws any other error', () => {
    const overflowCompile = () => {
      throw new RangeError('Maximum call stack size exceeded');
    };
    const otherError = new RangeError('Invalid array length');

    assert.deepEqual(compileBuiltScript('', 0, '/work/entry.js', overflowCompile), {
      rule: 'source-too-deep',
      message: 'The built script nests code deeper than the build can read',
      fix: FIXES['source-too-deep'],
      file: '/work/entry.js',
      line: 1,
      column: 1,
    });
    assert.throws(() => compileBuiltScript('', 0, '/work/entry.js', () => { throw otherError; }), (error) => error === otherError);
  });
});
