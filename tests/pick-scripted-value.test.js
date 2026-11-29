import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickScriptedValue } from '../src/pick-scripted-value.js';
import { nestValue, OUT_OF_STACK_DEPTH } from './support/nest-value.js';

/** @typedef {{ index: number, word: string }} Word */

/** @type {import('../src/pick-scripted-value.js').PickRule<Word>} */
const RULE = {
  scenarioKey: 'answers',
  valueNoun: 'value',
  earlierAnsweredText: 'earlier words',
  findKey: (keys, answered) => keys.find((key) => answered.word === key) ?? null,
  noKeyMessage: 'No key of answers matches the word',
};

/**
 * Picks a value for each word in turn, as the simulation answers its calls in order.
 * @param {Function | Record<string, unknown>} scripted
 * @param {string[]} words
 * @returns {import('../src/pick-scripted-value.js').PickedValue[]}
 */
function pickWords(scripted, words) {
  const earlierWords = [];

  return words.map((word, index) => {
    const answered = { index, word };
    const picked = pickScriptedValue(scripted, answered, earlierWords, `word ${index}`, RULE);

    earlierWords.push(answered);
    return picked;
  });
}

describe('pickScriptedValue', () => {
  it('gives the value of the key that the rule finds, and names that key as the source', () => {
    assert.deepEqual(pickWords({ a: 1, b: 2 }, ['b']), [{ value: 2, source: 'key "b" of answers', unansweredMessage: null }]);
  });

  it('gives the message of the rule when no key decides the word, and treats a missing scenario key as an empty object', () => {
    const unanswered = { value: undefined, source: 'answers', unansweredMessage: 'No key of answers matches the word' };

    assert.deepEqual(pickWords({ a: 1 }, ['c']), [unanswered]);
    assert.deepEqual(pickScriptedValue(undefined, { index: 0, word: 'a' }, [], 'word 0', RULE), unanswered);
  });

  it('gives each element of a list at the count of earlier words that its key decided, then says the list is used up', () => {
    const picked = pickWords({ a: ['first', 'second'], b: 'other' }, ['a', 'b', 'a', 'a']);

    assert.deepEqual(picked.map((each) => each.value), ['first', 'other', 'second', undefined]);
    assert.equal(picked[2].source, 'element 1 of the list of key "a"');
    assert.equal(picked[3].unansweredMessage, 'The list of key "a" holds 2 values, which earlier words used up, so it has none for word 3. Add a value to the list');
  });

  it('says an empty list has no value', () => {
    assert.equal(pickWords({ a: [] }, ['a'])[0].unansweredMessage, 'The list of key "a" is empty, so it has none for word 0. Add a value to the list');
  });

  it('calls a function with copies of the word and the earlier words, as the scenario key or as the value of a key', () => {
    /** @type {unknown[][]} */
    const seen = [];
    const record = (answered, earlierWords) => {
      seen.push([answered, earlierWords]);
      answered.word = 'changed';
      return answered.index;
    };
    const picked = pickWords(record, ['a', 'b']);

    assert.deepEqual(picked, [
      { value: 0, source: 'the answers function', unansweredMessage: null },
      { value: 1, source: 'the answers function', unansweredMessage: null },
    ]);
    assert.deepEqual(seen[1], [{ index: 1, word: 'changed' }, [{ index: 0, word: 'a' }]]);
    assert.equal(pickWords({ a: record }, ['a'])[0].source, 'the function of key "a"');
  });

  it('calls no function whose copies run out of stack, gives no value for it, and throws any other error of the copies', () => {
    let callCount = 0;
    const count = () => {
      callCount += 1;
      return 1;
    };
    const deepWord = { index: 0, word: 'a', extra: nestValue(OUT_OF_STACK_DEPTH) };

    assert.deepEqual(pickScriptedValue({ a: count }, deepWord, [], 'word 0', RULE), {
      value: undefined,
      source: 'the function of key "a"',
      unansweredMessage: 'The simulator cannot give the function of key "a" copies of word 0 and the earlier words, since they nest deeper than it can copy, such as for options or args that the script nests deep. Nest them less deep',
    });
    assert.equal(pickScriptedValue(count, { index: 1, word: 'b' }, [deepWord], 'word 1', RULE).value, undefined);
    assert.equal(callCount, 0);
    assert.throws(() => pickScriptedValue(count, { index: 0, word: 'a', extra: () => 1 }, [], 'word 0', RULE), { name: 'DataCloneError' });
  });

  it('keeps the rejection of a promise that a function gives from reaching the process as unhandled', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);

    process.on('unhandledRejection', onUnhandled);
    try {
      const picked = pickWords(() => Promise.reject(new Error('late')), ['a']);

      assert.ok(picked[0].value instanceof Promise);
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    assert.deepEqual(unhandled, []);
  });
});
