import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { formatSweepJson } from '../src/format-sweep-json.js';

const ROLE = Object.freeze({ role: 'fix', line: 4, column: 30, endTexts: ['no fix'], logTexts: [], scenario: 'fixed', call: 0, label: 'fix', end: { kind: 'returned', status: 'fixed' }, newLogs: [], shown: false });
const END_FINDING = { rule: 'dead-agent-end-missing', message: 'With call 0 (label "fix") of the scenario "fixed" dead, the simulation returns the status "fixed", which does not hold "no fix" of a // @dead-agent-end comment of the role "fix"', fix: 'Make the script end with that text when an agent of the role dies, or change the comment', file: 'flow.js', line: 4, column: 30 };
const CONTRACT_FINDING = { rule: 'meta-not-first', message: 'The script does not open with meta', fix: 'Move meta first', file: 'refused.js', line: 1, column: 1 };

describe('formatSweepJson', () => {
  it('gives ok, the runtime version once, and each script with its scenarios file in place of its runtime', () => {
    const flow = { ok: false, script: 'flow.js', runtime: '2.1.332', scenarioCount: 1, roles: [ROLE], findings: [END_FINDING], unread: [] };
    const clean = { ok: true, script: 'clean.js', runtime: '2.1.332', scenarioCount: 2, roles: [], findings: [], unread: [] };
    const json = formatSweepJson([{ scenarios: 'flow.scenarios.js', result: flow }, { scenarios: 'clean.scenarios.js', result: clean }], false);

    // deepEqual ignores key order, and the printed JSON holds the keys in this order.
    assert.deepEqual(Object.keys(json.scripts[0]), ['ok', 'script', 'scenarios', 'scenarioCount', 'roles', 'findings', 'unread']);
    assert.deepEqual(json, {
      ok: false,
      runtime: CONTRACT_RUNTIME_VERSION,
      scripts: [
        { ok: false, script: 'flow.js', scenarios: 'flow.scenarios.js', scenarioCount: 1, roles: [ROLE], findings: [END_FINDING], unread: [] },
        { ok: true, script: 'clean.js', scenarios: 'clean.scenarios.js', scenarioCount: 2, roles: [], findings: [], unread: [] },
      ],
    });
  });

  it('gives null roles, the contract findings and the unread scenarios of a refused script', () => {
    const unread = [{ scenario: 'a', reason: 'refused' }];
    const refused = { ok: false, script: 'refused.js', runtime: '2.1.332', scenarioCount: 1, roles: null, findings: [CONTRACT_FINDING], unread };

    assert.deepEqual(formatSweepJson([{ scenarios: 's.js', result: refused }], false).scripts, [
      { ok: false, script: 'refused.js', scenarios: 's.js', scenarioCount: 1, roles: null, findings: [CONTRACT_FINDING], unread },
    ]);
  });

  it('gives ok true when the command passes it', () => {
    assert.deepEqual(formatSweepJson([], true), { ok: true, runtime: CONTRACT_RUNTIME_VERSION, scripts: [] });
  });
});
