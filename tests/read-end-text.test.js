import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readEndText } from '../src/read-end-text.js';

describe('readEndText', () => {
  it('gives the status of a returned object, and an empty text for a return with no status', () => {
    assert.equal(readEndText({ kind: 'returned', value: { status: 'done' } }), 'done');
    assert.equal(readEndText({ kind: 'returned', value: { status: '' } }), '');
    assert.equal(readEndText({ kind: 'returned', value: 'done' }), '');
    assert.equal(readEndText({ kind: 'returned', value: null }), '');
  });

  it('gives the name and the message of a thrown error', () => {
    assert.equal(readEndText({ kind: 'threw', name: 'TypeError', message: 'no review', frames: [] }), 'TypeError: no review');
  });
});
