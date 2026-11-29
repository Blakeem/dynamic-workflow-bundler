import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isNestedTooDeep, NESTING_LIMIT } from '../src/nesting-limit.js';
import { nestValue, OUT_OF_STACK_DEPTH } from './support/nest-value.js';

/**
 * @param {number} depth
 * @returns {unknown[]} Lists nested `depth` deep, with 1 at the bottom.
 */
function nestList(depth) {
  let value = [1];

  for (let level = 1; level < depth; level += 1) value = [value];
  return value;
}

describe('isNestedTooDeep', () => {
  it('is false for a value that is no object and for objects and lists up to the nesting limit', () => {
    assert.equal(isNestedTooDeep(1), false);
    assert.equal(isNestedTooDeep(null), false);
    assert.equal(isNestedTooDeep({}), false);
    assert.equal(isNestedTooDeep(nestValue(NESTING_LIMIT)), false);
    assert.equal(isNestedTooDeep(nestList(NESTING_LIMIT)), false);
  });

  it('is true for an object or a list one level past the limit, at any key of a wide value', () => {
    assert.equal(isNestedTooDeep(nestValue(NESTING_LIMIT + 1)), true);
    assert.equal(isNestedTooDeep(nestList(NESTING_LIMIT + 1)), true);
    assert.equal(isNestedTooDeep({ first: 1, second: [2, { third: nestValue(NESTING_LIMIT - 2) }] }), true);
  });

  it('runs no deeper on the stack for a value that a recursive walk cannot get through', () => {
    assert.equal(isNestedTooDeep(nestValue(OUT_OF_STACK_DEPTH)), true);
  });
});
