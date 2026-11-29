import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { formatOversizeReason, READ_BYTE_LIMIT } from '../src/read-byte-limit.js';
import { readProbeReport } from '../src/read-probe-report.js';
import { writeSizedFile } from './support/write-sized-file.js';

const MEASURED_TEXT = await readFile(new URL('./fixtures/runtime/runtime-probe.measured.json', import.meta.url), 'utf8');
const MEASURED = JSON.parse(MEASURED_TEXT);
const NO_REPORT_MESSAGE = 'holds no object whose probe is dwfb-runtime-probe and whose facts are strings, as the probe script returns, at its top or under result';

const folder = await mkdtemp(join(tmpdir(), 'dwfb-read-probe-report-'));
after(async () => {
  await rm(folder, { recursive: true, force: true });
});

/**
 * @param {string} name
 * @param {string} text
 * @returns {Promise<string>} The file's path.
 */
async function writeReport(name, text) {
  const file = join(folder, name);
  await writeFile(file, text);
  return file;
}

describe('readProbeReport', () => {
  it('reads the output of the Workflow tool, which holds the probe report under result', async () => {
    assert.deepEqual(await readProbeReport(await writeReport('tool-output.json', MEASURED_TEXT)), MEASURED.result);
  });

  it('reads the bare probe report as it reads one under result', async () => {
    assert.deepEqual(await readProbeReport(await writeReport('bare.json', JSON.stringify(MEASURED.result))), MEASURED.result);
  });

  it('reads a file that opens with a byte order mark', async () => {
    assert.deepEqual(await readProbeReport(await writeReport('mark.json', `﻿${MEASURED_TEXT}`)), MEASURED.result);
  });

  it('rejects a missing file, a folder and a path that ends in a path separator', async () => {
    const missing = join(folder, 'missing.json');
    const subfolder = join(folder, 'subfolder');
    await mkdir(subfolder);
    const separatorEnding = `${await writeReport('report.json', MEASURED_TEXT)}/`;

    await assert.rejects(readProbeReport(missing), { name: 'UsageError', message: `The probe report ${missing} does not exist` });
    await assert.rejects(readProbeReport(subfolder), { name: 'UsageError', message: `The probe report ${subfolder} is not a file` });
    await assert.rejects(readProbeReport(separatorEnding), { name: 'UsageError', message: `The probe report ${separatorEnding} is not a file` });
  });

  it('rejects a file larger than READ_BYTE_LIMIT unread, with its size', async () => {
    const file = join(folder, 'large.json');
    await writeSizedFile(file, READ_BYTE_LIMIT + 1);

    await assert.rejects(readProbeReport(file), { name: 'UsageError', message: `The probe report ${file} is ${formatOversizeReason(READ_BYTE_LIMIT + 1)}` });
  });

  it('rejects a path that stat refuses for a cause other than a missing file, with the cause', async () => {
    const file = join(folder, 'a\0.json');

    await assert.rejects(readProbeReport(file), { name: 'UsageError', message: `The probe report ${file} cannot be read (ERR_INVALID_ARG_VALUE)` });
  });

  it('rejects a file that cannot be read, with the cause', async (context) => {
    if (process.platform === 'win32') return context.skip('Windows reads every file that chmod changes');
    if (process.getuid?.() === 0) return context.skip('root reads every file');
    const file = await writeReport('locked.json', MEASURED_TEXT);
    await chmod(file, 0o000);

    try {
      await assert.rejects(readProbeReport(file), { name: 'UsageError', message: `The probe report ${file} cannot be read (EACCES)` });
    } finally {
      await chmod(file, 0o644);
    }
  });

  it('rejects a file that is no JSON, with the reason and the line and column where its text breaks JSON', async () => {
    const cases = [
      ['broken.json', '{"a": x}', 'at line 1, column 7. Expected a value'],
      ['broken-lines.json', '{\n  "probe": "a",\n  "facts": \u001b[31m\n}', 'at line 3, column 12. Expected a value'],
      ['broken-lone-cr.json', '{\r"a": 1\r"b": 2}', 'at line 3, column 1. Expected a comma or a } after a property value'],
      ['broken-mark-crlf.json', '﻿{\r\n"a": tru}', 'at line 2, column 6. Expected a value'],
    ];

    for (const [name, text, place] of cases) {
      const file = await writeReport(name, text);
      await assert.rejects(readProbeReport(file), { name: 'UsageError', message: `The probe report ${file} is no JSON ${place}` });
    }
  });

  it('rejects JSON that holds no probe report at its top or under result', async () => {
    const values = [
      null,
      [MEASURED.result],
      { result: { ...MEASURED.result, probe: 'other' } },
      { result: { result: MEASURED.result } },
      { ...MEASURED.result, facts: { a: 1 } },
      { report: MEASURED.result },
    ];

    for (const [index, value] of values.entries()) {
      const file = await writeReport(`no-report-${index}.json`, JSON.stringify(value));
      await assert.rejects(readProbeReport(file), { name: 'UsageError', message: `The probe report ${file} ${NO_REPORT_MESSAGE}` });
    }
  });

  it('rejects a probe report of another version, and says to write and run the probe script again', async () => {
    const cases = [
      [{ ...MEASURED.result, version: 2 }, '2'],
      [{ result: { ...MEASURED.result, version: '1' } }, '"1"'],
      [{ probe: MEASURED.result.probe, facts: MEASURED.result.facts }, 'undefined'],
    ];

    for (const [index, [value, versionText]] of cases.entries()) {
      const file = await writeReport(`version-${index}.json`, JSON.stringify(value));
      await assert.rejects(readProbeReport(file), {
        name: 'UsageError',
        message: `The probe report ${file} is of version ${versionText}, and this dwfb checks version 1. Write the probe script again with dwfb probe --out, run it again, and check its new report`,
      });
    }
  });
});
