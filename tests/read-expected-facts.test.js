import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { RUNTIME_GLOBAL_NAMES } from '../src/contract.js';
import { findExpectedFacts } from '../src/find-expected-facts.js';
import { PROBE_SCRIPT_FILE, PROBE_VERSION } from '../src/probe-script.js';
import { readExpectedFacts } from '../src/read-expected-facts.js';
import { simulate } from '../src/simulate.js';

const MEASURED = JSON.parse(await readFile(new URL('./fixtures/runtime/runtime-probe.measured.json', import.meta.url), 'utf8'));

describe('readExpectedFacts', () => {
  it('simulates a probe script that makes no call which asks for a scripted return, and returns PROBE_VERSION', async () => {
    const trace = await simulate({ script: PROBE_SCRIPT_FILE, scenario: {} });

    assert.equal(trace.end.kind, 'returned');
    assert.deepEqual(trace.calls, []);
    assert.equal(trace.end.value.version, PROBE_VERSION);
  });

  it('gives the same facts for a scenario with args and a budget total as for the scenario {}', async () => {
    const launchedTrace = await simulate({ script: PROBE_SCRIPT_FILE, scenario: { args: { a: 1 }, budget: { total: 1000, spent: 10 } } });

    assert.deepEqual(findExpectedFacts(launchedTrace), await readExpectedFacts());
  });

  it('gives the keys of the measured probe report, in its order', async () => {
    assert.deepEqual(Object.keys(await readExpectedFacts()), Object.keys(MEASURED.result.facts));
  });

  it('gives the runtime own global names as the text of globals: own names, which the measured report holds', async () => {
    const expectedText = `ok: ${[...RUNTIME_GLOBAL_NAMES].sort().join(',')}`;

    assert.equal((await readExpectedFacts())['globals: own names'], expectedText);
    assert.equal(MEASURED.result.facts['globals: own names'], expectedText);
  });
});
