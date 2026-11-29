import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { capitalize } from '../src/capitalize.js';

describe('capitalize', () => {
  it('puts the first character in upper case and keeps the rest, also for an empty text', () => {
    assert.equal(capitalize('key "a" of respond'), 'Key "a" of respond');
    assert.equal(capitalize(''), '');
  });
});
