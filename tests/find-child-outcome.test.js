import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findChildOutcome, findDecidingTargetKey, formatChildCallName } from '../src/find-child-outcome.js';
import { NESTING_LIMIT } from '../src/nesting-limit.js';
import { nestValue, OUT_OF_STACK_DEPTH } from './support/nest-value.js';

const OUTCOME_FORM = '{ returns: <value> } or { throws: { name, message } }';
const THROWS_FORM = '{ name, message }, where message is a string and name is a string of 1 or more characters or absent for Error';

/**
 * @param {number} index
 * @param {string} target A name, or a path that ends in `.js`.
 * @returns {import('../src/find-child-outcome.js').PendingChildCall}
 */
function createChildCall(index, target) {
  const isPath = target.endsWith('.js');

  return { index, name: isPath ? null : target, scriptPath: isPath ? target : null, args: { index } };
}

/**
 * Answers each target in turn, as the simulation answers its child calls in call order.
 * @param {import('../src/simulate.js').Children | undefined} children
 * @param {string[]} targets
 * @returns {import('../src/find-child-outcome.js').ChildOutcomeResult[]}
 */
function answerTargets(children, targets) {
  const earlierChildCalls = [];

  return targets.map((target, index) => {
    const childCall = createChildCall(index, target);
    const result = findChildOutcome(children, childCall, earlierChildCalls);

    earlierChildCalls.push(result.kind === 'answered' ? { ...childCall, outcome: result.outcome } : childCall);
    return result;
  });
}

/**
 * @param {unknown} value
 * @returns {import('../src/find-child-outcome.js').ChildOutcomeResult}
 */
const returned = (value) => ({ kind: 'answered', outcome: { kind: 'returned', value } });

/**
 * @param {string} reason
 * @param {string} message
 * @returns {import('../src/find-child-outcome.js').ChildOutcomeResult}
 */
const stopped = (reason, message) => ({ kind: 'stopped', reason, message });

describe('the key that decides a child call', () => {
  it("is the longest key that the target ends with, and the key '' for a target no other key ends with", () => {
    assert.equal(findDecidingTargetKey(['docs', 'gather-docs', ''], 'gather-docs'), 'gather-docs');
    assert.equal(findDecidingTargetKey(['gather-docs', 'docs'], 'more-docs'), 'docs');
    assert.equal(findDecidingTargetKey(['docs', ''], './review.js'), '');
    assert.equal(findDecidingTargetKey(['docs'], './review.js'), null);
  });
});

describe('a children object', () => {
  it('answers each child call with the value of the longest key that its target ends with', () => {
    const children = { 'docs.js': { returns: 'short' }, 'gather-docs.js': { returns: 'long' }, '': { returns: 'any' } };

    assert.deepEqual(answerTargets(children, ['./gather-docs.js', 'dir/docs.js', 'review']), [returned('long'), returned('short'), returned('any')]);
  });

  it('stops a child call that no key matches, with a message that names its target and the key to add', () => {
    const noKeyMessage = (childName) => `No key of children matches ${childName}. Add a key that the target ends with, or the key ''`;

    assert.deepEqual(answerTargets({ review: { returns: 1 } }, ['gather-docs', './child.js']), [
      stopped('child-unanswered', noKeyMessage('child call 0 (name "gather-docs")')),
      stopped('child-unanswered', noKeyMessage('child call 1 (scriptPath "./child.js")')),
    ]);
    assert.deepEqual(answerTargets(undefined, ['gather-docs']), [stopped('child-unanswered', noKeyMessage('child call 0 (name "gather-docs")'))]);
  });

  it('gives a list element by element to the child calls its key decides, and none past its end', () => {
    const results = answerTargets({ docs: [{ returns: 1 }, { returns: 2 }], review: { returns: 'r' } }, ['docs', 'review', 'docs', 'docs']);

    assert.deepEqual(results.slice(0, 3), [returned(1), returned('r'), returned(2)]);
    assert.deepEqual(results[3], stopped('child-unanswered', 'The list of key "docs" holds 2 child outcomes, which earlier child calls used up, so it has none for child call 3 (name "docs"). Add a child outcome to the list'));
  });

  it('stops a child call whose key holds an empty list, with a message that says the list is empty', () => {
    assert.deepEqual(answerTargets({ docs: [] }, ['docs'])[0], stopped('child-unanswered', 'The list of key "docs" is empty, so it has none for child call 0 (name "docs"). Add a child outcome to the list'));
  });
});

describe('a children function', () => {
  it('gets a copy of the child call and of the earlier child calls with their outcomes, and gives the outcome', () => {
    const seen = [];
    const children = (childCall, earlierChildCalls) => {
      seen.push([childCall, earlierChildCalls]);
      childCall.args.index = 99;
      return { returns: earlierChildCalls.length };
    };
    const results = answerTargets(children, ['docs', './child.js']);

    assert.deepEqual(results, [returned(0), returned(1)]);
    assert.deepEqual(seen[1], [
      { index: 1, name: null, scriptPath: './child.js', args: { index: 99 } },
      [{ index: 0, name: 'docs', scriptPath: null, args: { index: 0 }, outcome: { kind: 'returned', value: 0 } }],
    ]);
  });

  it("is called for a key's value, and stops a child call it gives undefined", () => {
    assert.deepEqual(answerTargets({ docs: () => ({ returns: 'from key' }) }, ['docs']), [returned('from key')]);
    assert.deepEqual(answerTargets(() => undefined, ['docs']), [stopped('child-unanswered', `The children function gives undefined to child call 0 (name "docs"). Give it ${OUTCOME_FORM}`)]);
    assert.deepEqual(answerTargets({ docs: () => undefined }, ['docs']), [stopped('child-unanswered', `The function of key "docs" gives undefined to child call 0 (name "docs"). Give it ${OUTCOME_FORM}`)]);
  });

  it('throws what the function throws', () => {
    const failure = new Error('boom');

    assert.throws(() => answerTargets(() => {
      throw failure;
    }, ['docs']), (error) => error === failure);
  });

  it('stops a child call it gives a promise, and lets no rejection of the promise reach the process', async () => {
    const results = answerTargets(() => Promise.reject(new Error('late')), ['docs']);

    assert.deepEqual(results, [stopped('child-wrong-type', `The children function gives child call 0 (name "docs") a Promise, and a child outcome is ${OUTCOME_FORM}. Give it one of the two`)]);
    await new Promise((resolve) => setImmediate(resolve));
  });
});

describe('the form of a child outcome', () => {
  it('gives a returned outcome with a JSON copy of the value, and no value for undefined', () => {
    const value = { list: [1, { a: 'b' }] };
    const [result] = answerTargets({ '': { returns: value } }, ['docs']);

    assert.deepEqual(result, returned(value));
    assert.notEqual(/** @type {any} */ (result).outcome.value, value);
    assert.deepEqual(answerTargets({ '': { returns: undefined } }, ['docs']), [{ kind: 'answered', outcome: { kind: 'returned' } }]);
    assert.deepEqual(answerTargets({ '': { returns: [1, 2] } }, ['docs']), [returned([1, 2])]);
  });

  it('gives a threw outcome with the name Error when the name is absent', () => {
    assert.deepEqual(answerTargets({ '': { throws: { name: 'TypeError', message: 'no docs' } } }, ['docs']), [{ kind: 'answered', outcome: { kind: 'threw', name: 'TypeError', message: 'no docs' } }]);
    assert.deepEqual(answerTargets({ '': { throws: { message: '' } } }, ['docs']), [{ kind: 'answered', outcome: { kind: 'threw', name: 'Error', message: '' } }]);
  });

  it('stops a child call that gets a value that is no plain object of one key returns or throws', () => {
    const wrongType = (described) => stopped('child-wrong-type', `Key "" of children gives child call 0 (name "docs") ${described}, and a child outcome is ${OUTCOME_FORM}. Give it one of the two`);
    const cases = [
      ['text', 'a string'],
      [null, 'null'],
      [new Map(), 'a Map'],
      [{}, 'an object with no key'],
      [{ return: 1 }, 'an object with the key "return"'],
      [{ returns: 1, throws: { message: 'm' } }, 'an object with the keys "returns", "throws"'],
    ];

    for (const [value, described] of cases) assert.deepEqual(answerTargets({ '': value }, ['docs']), [wrongType(described)]);
    assert.deepEqual(answerTargets({ '': [[{ returns: 1 }]] }, ['docs']), [
      stopped('child-wrong-type', `Element 0 of the list of key "" gives child call 0 (name "docs") an array, and a child outcome is ${OUTCOME_FORM}. Give it one of the two`),
    ]);
  });

  it('stops a child call whose throws is no { name, message } of the right types', () => {
    const wrongThrows = (described) => stopped('child-wrong-type', `Key "" of children gives child call 0 (name "docs") throws as ${described}, and throws takes ${THROWS_FORM}. Give it such an object`);
    const cases = [
      [new TypeError('x'), 'an Error'],
      ['boom', 'a string'],
      [{ message: 'm', code: 'E' }, 'an object with the key "code"'],
      [{ name: 'Error' }, 'an object with no message'],
      [{ message: 5 }, 'an object whose message is a number'],
      [{ name: '', message: 'm' }, 'an object whose name is an empty string'],
      [{ name: null, message: 'm' }, 'an object whose name is null'],
    ];

    for (const [throwsValue, described] of cases) assert.deepEqual(answerTargets({ '': { throws: throwsValue } }, ['docs']), [wrongThrows(described)]);
  });

  it('stops a child call whose returns holds a value that JSON cannot carry', () => {
    assert.deepEqual(answerTargets({ '': { returns: { list: [1n] } } }, ['docs']), [
      stopped('child-not-json', 'Key "" of children gives child call 0 (name "docs") returns that holds a BigInt at list[0], which JSON cannot carry. Give it JSON values only'),
    ]);
    assert.deepEqual(answerTargets({ '': { returns: Number.NaN } }, ['docs']), [
      stopped('child-not-json', 'Key "" of children gives child call 0 (name "docs") returns that is the number NaN, which JSON cannot carry. Give it JSON values only'),
    ]);
  });

  it('stops a child call whose returns nests past the nesting limit, or too deep for its JSON check, and throws any other error of that check', () => {
    const throwing = { get a() { throw new TypeError('getter failed'); } };
    const tooDeep = stopped('child-not-json', `Key "" of children gives child call 0 (name "docs") returns that nests deeper than the ${NESTING_LIMIT} levels that the simulator can copy. Nest it less deep`);

    assert.deepEqual(answerTargets({ '': { returns: nestValue(NESTING_LIMIT) } }, ['docs']), [returned(nestValue(NESTING_LIMIT))]);
    assert.deepEqual(answerTargets({ '': { returns: nestValue(NESTING_LIMIT + 1) } }, ['docs']), [tooDeep]);
    assert.deepEqual(answerTargets({ '': { returns: nestValue(OUT_OF_STACK_DEPTH) } }, ['docs']), [tooDeep]);
    assert.throws(() => answerTargets({ '': { returns: throwing } }, ['docs']), { name: 'TypeError', message: 'getter failed' });
  });

  it('calls a children function at each child call after a returns at the nesting limit, and stops a child call whose function cannot get copies of the earlier child calls', () => {
    const deepChildCall = { ...createChildCall(0, 'docs'), args: nestValue(OUT_OF_STACK_DEPTH), outcome: { kind: 'returned' } };

    assert.deepEqual(answerTargets(() => ({ returns: nestValue(NESTING_LIMIT) }), ['docs', 'docs']), [returned(nestValue(NESTING_LIMIT)), returned(nestValue(NESTING_LIMIT))]);
    assert.deepEqual(findChildOutcome(() => ({ returns: 1 }), createChildCall(1, 'docs'), [deepChildCall]), stopped(
      'child-unanswered',
      'The simulator cannot give the children function copies of child call 1 (name "docs") and the earlier child calls, since they nest deeper than it can copy, such as for options or args that the script nests deep. Nest them less deep',
    ));
  });
});

describe('the name of a child call', () => {
  it('names the index and the target, with its hidden characters escaped', () => {
    assert.equal(formatChildCallName({ index: 2, name: 'gather-docs', scriptPath: null }), 'child call 2 (name "gather-docs")');
    assert.equal(formatChildCallName({ index: 0, name: null, scriptPath: 'a\nb.js' }), 'child call 0 (scriptPath "a\\u{000A}b.js")');
  });
});
