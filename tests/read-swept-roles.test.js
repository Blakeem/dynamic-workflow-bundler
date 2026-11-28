import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readSweptRoles } from '../src/read-swept-roles.js';
import { placeOf } from './support/place-of.js';

describe('readSweptRoles', () => {
  it('gives every role, and each role that no // @unreached comment marks with its texts and the place of its first label, and no problem for a comment of a marked role', () => {
    const text = [
      "export const meta = { name: 's', description: 'd' };",
      '// @dead-agent-end no plan',
      "await agent('Plan.', { label: 'plan' });",
      '// @unreached only a manual run audits',
      "await agent('Audit.', { label: 'audit' });",
      '// @dead-agent-end no audit',
      "await agent('Audit again.', { label: 'audit' });",
      '// @dead-agent-log fix died',
      "await agent('Fix.', { label: `fix:${1}` });",
      '',
    ].join('\n');

    assert.deepEqual(readSweptRoles(text), {
      roles: ['plan', 'audit', 'fix'],
      sweptRoles: [
        { role: 'plan', ...placeOf(text, "'plan' }"), endTexts: ['no plan'], logTexts: [] },
        { role: 'fix', ...placeOf(text, '`fix:'), endTexts: [], logTexts: ['fix died'] },
      ],
      problems: [],
    });
  });

  it('places each problem at its comment', () => {
    const text = "export const meta = { name: 's', description: 'd' };\nconst mode = 'fast'; // @dead-agent-end fast\n";

    assert.deepEqual(readSweptRoles(text).problems, [{ rule: 'dead-agent-misplaced', message: 'The // @dead-agent-end comment is not alone on the line above a label', ...placeOf(text, '// @dead') }]);
  });
});
