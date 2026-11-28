import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatUnreadLine } from '../src/format-unread-line.js';

describe('formatUnreadLine', () => {
  it('names the script, the scenario and the reason, with a full stop', () => {
    assert.equal(formatUnreadLine('flow.js', { scenario: 'plans', reason: 'refused' }), 'flow.js plans: not read, since refused.');
  });

  it('writes each hidden character of the scenario as its escape', () => {
    assert.equal(formatUnreadLine('flow.js', { scenario: 'a\u001Bb', reason: 'refused' }), 'flow.js a\\u{001B}b: not read, since refused.');
  });
});
