import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatSweepText } from '../src/format-sweep-text.js';

const END_FINDING = { rule: 'dead-agent-end-missing', message: 'With call 0 (label "fix") of the scenario "fixed" dead, the simulation returns the status "fixed", which does not hold "no fix" of a // @dead-agent-end comment of the role "fix"', fix: 'Make the script end with that text when an agent of the role dies, or change the comment', file: 'flow.js', line: 4, column: 30 };
const CONTRACT_FINDING = { rule: 'meta-not-first', message: 'The script does not open with meta', fix: 'Move meta first', file: 'flow.js', line: 1, column: 1 };

/**
 * @param {Partial<import('../src/build-sweep.js').RoleSweep>} fields
 * @returns {import('../src/build-sweep.js').RoleSweep}
 */
function createRoleSweep(fields) {
  return { role: 'fix', line: 4, column: 30, endTexts: ['no fix'], logTexts: [], scenario: 'fixed', call: 0, label: 'fix', end: { kind: 'threw', name: 'Error', message: 'no fix' }, newLogs: [], shown: true, ...fields };
}

/**
 * @param {Partial<import('../src/sweep.js').SweepResult>} fields
 * @returns {import('../src/sweep.js').SweepResult}
 */
function createResult(fields) {
  return { ok: true, script: 'flow.js', runtime: '2.1.332', scenarioCount: 2, roles: [createRoleSweep({})], findings: [], unread: [], ...fields };
}

describe('formatSweepText', () => {
  it('prints the count of roles and a line per role in each of its three forms', () => {
    const roles = [
      createRoleSweep({}),
      createRoleSweep({ role: 'check', call: 3, scenario: 'second', shown: false }),
      createRoleSweep({ role: 'audit', scenario: null, call: null, label: null, end: null, newLogs: null, shown: false }),
    ];

    assert.equal(formatSweepText([createResult({ roles })]), [
      'flow.js: 3 roles',
      '  fix: shown, call 0 of "fixed"',
      '  check: not shown, call 3 of "second"',
      '  audit: not tested',
      '',
    ].join('\n'));
  });

  it('prints each finding before the count line, and the singular for one role', () => {
    const result = createResult({ ok: false, roles: [createRoleSweep({ shown: false })], findings: [END_FINDING] });

    assert.equal(formatSweepText([result]), [
      'flow.js:4:30 dead-agent-end-missing With call 0 (label "fix") of the scenario "fixed" dead, the simulation returns the status "fixed", which does not hold "no fix" of a // @dead-agent-end comment of the role "fix". Make the script end with that text when an agent of the role dies, or change the comment.',
      'flow.js: 1 role',
      '  fix: not shown, call 0 of "fixed"',
      '',
    ].join('\n'));
  });

  it('prints the count line of a script with no role', () => {
    assert.equal(formatSweepText([createResult({ roles: [] })]), 'flow.js: 0 roles\n');
  });

  it('prints the contract findings and a line per unread scenario of a refused script, and no role line', () => {
    const result = createResult({ ok: false, roles: null, findings: [CONTRACT_FINDING], unread: [{ scenario: 'a', reason: 'refused' }, { scenario: 'b\u0007', reason: 'refused' }] });

    assert.equal(formatSweepText([result]), [
      'flow.js:1:1 meta-not-first The script does not open with meta. Move meta first.',
      'flow.js a: not read, since refused.',
      'flow.js b\\u{0007}: not read, since refused.',
      '',
    ].join('\n'));
  });

  it('writes each hidden character of a role and a scenario as its escape', () => {
    const roles = [createRoleSweep({ role: 'fix​', scenario: 'line\nbreak' }), createRoleSweep({ role: 'audit\u0000', scenario: null, call: null, shown: false })];

    assert.equal(formatSweepText([createResult({ roles })]), 'flow.js: 2 roles\n  fix\\u{200B}: shown, call 0 of "line\\u{000A}break"\n  audit\\u{0000}: not tested\n');
  });

  it('prints each script in the order given, and nothing for none', () => {
    const second = createResult({ script: 'second.js', roles: [] });

    assert.equal(formatSweepText([createResult({}), second]), 'flow.js: 1 role\n  fix: shown, call 0 of "fixed"\nsecond.js: 0 roles\n');
    assert.equal(formatSweepText([]), '');
  });
});
