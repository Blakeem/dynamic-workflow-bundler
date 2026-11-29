import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isProbeReport, PROBE_NAME, PROBE_SCRIPT_FILE, PROBE_SCRIPT_START, PROBE_VERSION } from '../src/probe-script.js';
import { validate } from '../src/validate.js';

const MEASURED = JSON.parse(await readFile(new URL('./fixtures/runtime/runtime-probe.measured.json', import.meta.url), 'utf8'));

describe('the probe script', () => {
  it('is probes/runtime-probe.js, and its text starts with PROBE_SCRIPT_START', async () => {
    assert.equal(PROBE_SCRIPT_FILE, fileURLToPath(new URL('../probes/runtime-probe.js', import.meta.url)));
    assert.ok((await readFile(PROBE_SCRIPT_FILE, 'utf8')).startsWith(PROBE_SCRIPT_START));
  });

  it('breaks no rule of the contract', async () => {
    assert.deepEqual((await validate({ script: PROBE_SCRIPT_FILE })).findings, []);
  });

  it('gave the measured probe report the name and the version the constants state', () => {
    assert.equal(MEASURED.result.probe, PROBE_NAME);
    assert.equal(MEASURED.result.version, PROBE_VERSION);
  });
});

describe('isProbeReport', () => {
  it('accepts an object whose probe is PROBE_NAME and whose facts are strings, whatever its version', () => {
    assert.equal(isProbeReport(MEASURED.result), true);
    assert.equal(isProbeReport({ probe: PROBE_NAME, version: 2, facts: {} }), true);
    assert.equal(isProbeReport({ probe: PROBE_NAME, facts: { a: 'ok: 1' } }), true);
  });

  it('refuses another value, another probe name, and facts that are no object of strings', () => {
    const refused = [
      null,
      'text',
      [],
      MEASURED,
      { probe: 'other', version: 1, facts: {} },
      { version: 1, facts: {} },
      { probe: PROBE_NAME, version: 1 },
      { probe: PROBE_NAME, version: 1, facts: null },
      { probe: PROBE_NAME, version: 1, facts: ['ok: 1'] },
      { probe: PROBE_NAME, version: 1, facts: { a: 1 } },
      { probe: PROBE_NAME, version: 1, facts: { a: 'ok: 1', b: null } },
    ];

    for (const value of refused) assert.equal(isProbeReport(value), false, JSON.stringify(value));
  });
});
