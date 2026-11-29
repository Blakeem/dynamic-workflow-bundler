import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findFactDifferences } from '../src/find-fact-differences.js';

describe('findFactDifferences', () => {
  it('gives no difference for equal facts in another order', () => {
    assert.deepEqual(findFactDifferences({ a: 'ok: 1', b: 'ok: 2' }, { b: 'ok: 2', a: 'ok: 1' }), []);
  });

  it('gives each changed and missing fact in the order of the expected facts, then each added fact in the order of the report', () => {
    const expectedFacts = { a: 'ok: 1', b: 'ok: 2', c: 'ok: 3' };
    const reportFacts = { z: 'ok: 26', c: 'ok: three', y: 'ok: 25', a: 'ok: 1' };

    assert.deepEqual(findFactDifferences(expectedFacts, reportFacts), [
      { fact: 'b', runtime: null, expected: 'ok: 2' },
      { fact: 'c', runtime: 'ok: three', expected: 'ok: 3' },
      { fact: 'z', runtime: 'ok: 26', expected: null },
      { fact: 'y', runtime: 'ok: 25', expected: null },
    ]);
  });

  it('compares each text as written, with case and spaces', () => {
    assert.deepEqual(findFactDifferences({ a: 'ok: x', b: 'ok: y' }, { a: 'ok: X', b: 'ok: y ' }), [
      { fact: 'a', runtime: 'ok: X', expected: 'ok: x' },
      { fact: 'b', runtime: 'ok: y ', expected: 'ok: y' },
    ]);
  });

  it('reads a fact named for a key of Object.prototype only as an own key', () => {
    assert.deepEqual(findFactDifferences({ toString: 'ok: 1' }, JSON.parse('{"__proto__": "ok: 2"}')), [
      { fact: 'toString', runtime: null, expected: 'ok: 1' },
      { fact: '__proto__', runtime: 'ok: 2', expected: null },
    ]);
  });
});
