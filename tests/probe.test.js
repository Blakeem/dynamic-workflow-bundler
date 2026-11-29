import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { probe } from '../src/probe.js';
import { READ_BYTE_LIMIT } from '../src/read-byte-limit.js';

const MEASURED_FILE = fileURLToPath(new URL('./fixtures/runtime/runtime-probe.measured.json', import.meta.url));
const MEASURED = JSON.parse(await readFile(MEASURED_FILE, 'utf8'));
const PROBE_TEXT = await readFile(new URL('../probes/runtime-probe.js', import.meta.url), 'utf8');
const FACT_COUNT = 122;

const folder = await mkdtemp(join(tmpdir(), 'dwfb-probe-'));
after(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('probe() with report', () => {
  it('finds no difference in the measured probe report', async () => {
    assert.deepEqual(await probe({ report: MEASURED_FILE }), { ok: true, runtime: CONTRACT_RUNTIME_VERSION, report: MEASURED_FILE, factCount: FACT_COUNT, differences: [] });
  });

  it('gives a changed, a missing and an added fact in that order, for a bare report and for one under result', async () => {
    const { ['values: budget total']: _missing, ...keptFacts } = MEASURED.result.facts;
    const facts = { ...keptFacts, 'values: budget remaining': 'ok: 5', 'values: added fact': 'ok: new' };
    const bareReport = join(folder, 'bare.json');
    const toolOutput = join(folder, 'tool-output.json');
    await writeFile(bareReport, JSON.stringify({ ...MEASURED.result, facts }));
    await writeFile(toolOutput, JSON.stringify({ ...MEASURED, result: { ...MEASURED.result, facts } }));
    const differences = [
      { fact: 'values: budget remaining', runtime: 'ok: 5', expected: 'ok: number' },
      { fact: 'values: budget total', runtime: null, expected: MEASURED.result.facts['values: budget total'] },
      { fact: 'values: added fact', runtime: 'ok: new', expected: null },
    ];

    assert.deepEqual(await probe({ report: bareReport }), { ok: false, runtime: CONTRACT_RUNTIME_VERSION, report: bareReport, factCount: FACT_COUNT, differences });
    assert.deepEqual(await probe({ report: toolOutput }), { ok: false, runtime: CONTRACT_RUNTIME_VERSION, report: toolOutput, factCount: FACT_COUNT, differences });
  });

  it('rejects a report of version 2', async () => {
    const report = join(folder, 'version-2.json');
    await writeFile(report, JSON.stringify({ ...MEASURED.result, version: 2 }));

    await assert.rejects(probe({ report }), { name: 'UsageError', message: /^The probe report .+ is of version 2, and this dwfb checks version 1\. Write the probe script again with dwfb probe --out/ });
  });

  it('rejects a report that does not exist', async () => {
    await assert.rejects(probe({ report: join(folder, 'missing.json') }), { name: 'UsageError', message: /^The probe report .+ does not exist$/ });
  });
});

describe('probe() with out', () => {
  it('writes the text of the probe script and creates a missing folder', async () => {
    const out = join(folder, 'new', 'runtime-probe.js');

    assert.deepEqual(await probe({ out }), { ok: true, runtime: CONTRACT_RUNTIME_VERSION, out, factCount: FACT_COUNT });
    assert.equal(await readFile(out, 'utf8'), PROBE_TEXT);
  });

  it('replaces a probe script that it wrote before', async () => {
    const out = join(folder, 'earlier.js');
    await writeFile(out, `${PROBE_TEXT.split('\n')[0]}\nreturn 1\n`);

    await probe({ out });
    assert.equal(await readFile(out, 'utf8'), PROBE_TEXT);
  });

  it('refuses a file that holds another text, and keeps its text', async () => {
    const cases = [
      ['notes.md', '# Notes\n'],
      ['empty.js', ''],
      ['other-workflow.js', "export const meta = { name: 'other', description: 'd' }\nreturn 1\n"],
      ['large.js', `${PROBE_TEXT}${' '.repeat(READ_BYTE_LIMIT)}`],
    ];

    for (const [name, text] of cases) {
      const out = join(folder, name);
      await writeFile(out, text);
      await assert.rejects(probe({ out }), { name: 'UsageError', message: `The out file ${out} exists and is no probe script that dwfb probe wrote, so remove the file or name another one` });
      assert.equal(await readFile(out, 'utf8'), text);
    }
  });

  it('refuses a folder, a path that ends in a path separator and a path inside a file', async () => {
    const subfolder = join(folder, 'subfolder');
    const file = join(folder, 'file.txt');
    await mkdir(subfolder);
    await writeFile(file, 'text');

    await assert.rejects(probe({ out: subfolder }), { name: 'UsageError', message: `The out path ${subfolder} is not a file` });
    await assert.rejects(probe({ out: `${subfolder}/` }), { name: 'UsageError', message: `The out path ${subfolder}/ names a folder. Name the probe script's file in it` });
    await assert.rejects(probe({ out: join(file, 'probe.js') }), { name: 'UsageError', message: `The out path ${join(file, 'probe.js')} is inside a file` });
  });
});

describe('probe() options', () => {
  it('rejects options that are no object, an unknown key, both out and report, and neither', async () => {
    const cases = [
      [undefined, 'probe() needs out, the path to write the probe script to, or report, the path of a probe report'],
      [null, 'probe() takes an options object'],
      ['report.json', 'probe() takes an options object'],
      [['report.json'], 'probe() takes an options object'],
      [{}, 'probe() needs out, the path to write the probe script to, or report, the path of a probe report'],
      [{ output: 'probe.js' }, 'probe() takes no option output'],
      [{ out: 'probe.js', report: 'report.json' }, 'probe() takes out or report, not both'],
    ];

    for (const [options, message] of cases) await assert.rejects(probe(options), { name: 'UsageError', message });
  });

  it('rejects an out or a report that is no string of 1 or more characters', async () => {
    const cases = [
      [{ out: '' }, 'probe() takes out as a path string of 1 or more characters'],
      [{ out: 5 }, 'probe() takes out as a path string of 1 or more characters'],
      [{ out: null }, 'probe() takes out as a path string of 1 or more characters'],
      [{ report: '' }, 'probe() takes report as a path string of 1 or more characters'],
      [{ report: ['report.json'] }, 'probe() takes report as a path string of 1 or more characters'],
    ];

    for (const [options, message] of cases) await assert.rejects(probe(options), { name: 'UsageError', message });
  });
});
