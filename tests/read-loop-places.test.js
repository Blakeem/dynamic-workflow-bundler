import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse } from 'acorn';
import { isWithinBranch, readLoopPlaces } from '../src/read-loop-places.js';
import { listTreeNodes } from '../src/syntax-tree.js';

/**
 * @param {string} text A script that names each identifier it asks for once.
 * @returns {(name: string) => import('../src/read-loop-places.js').LoopPlace | undefined} Gives the place of an identifier.
 */
function readPlaces(text) {
  const program = parse(text, { ecmaVersion: 'latest', sourceType: 'module' });
  const loopPlaces = readLoopPlaces(program);
  const nodes = listTreeNodes(program);
  return (name) => loopPlaces.get(nodes.find((node) => node.type === 'Identifier' && node.name === name));
}

/**
 * @param {string} text A script that holds the identifiers `first` and `second`.
 * @returns {boolean} Whether a round reaches `second` only through the code of the branch that holds `first`.
 */
function isReachedThrough(text) {
  const readPlace = readPlaces(text);
  return isWithinBranch(readPlace('second').branch, readPlace('first').branch);
}

describe('readLoopPlaces', () => {
  it('places the nodes in the repeated parts of a loop and no other node', () => {
    const readPlace = readPlaces('before; for (start; test; update) body; for (const key of list) value; after;');
    assert.deepEqual(['before', 'start', 'test', 'update', 'body', 'key', 'list', 'value', 'after'].filter((name) => readPlace(name) !== undefined), ['test', 'update', 'body', 'key', 'value']);
  });

  it('gives the repeated parts of the outermost loop to a node of an inner loop and of a function', () => {
    const text = 'while (test) { for (const key of list) (() => { value; })(); }';
    const readPlace = readPlaces(text);
    const partTexts = (name) => readPlace(name).repeatedParts.map(({ start, end }) => text.slice(start, end));

    assert.deepEqual(partTexts('value'), ['test', text.slice(text.indexOf('{'))]);
    assert.deepEqual(partTexts('list'), partTexts('value'));
  });

  it('puts code that an optional link, a logical operator or a default value can skip in a branch of its own', () => {
    for (const code of ['x?.a(first)', 'x?.[first]', 'x && first', 'x ??= first', '({ a = first } = x)', 'x ? first : 0']) {
      assert.equal(isReachedThrough(`while (true) { ${code}; second; }`), false, code);
    }
    for (const code of ['x.a(first)', 'first && x', 'x = first', 'first ? x : 0']) {
      assert.equal(isReachedThrough(`while (true) { ${code}; second; }`), true, code);
    }
  });

  it('puts the code after a jump in one branch, however many jumps the statements hold', () => {
    const jumps = 'if (x) continue; '.repeat(3);
    const readPlace = readPlaces(`while (true) { first; ${jumps} second; ${jumps} third; }`);

    assert.equal(isWithinBranch(readPlace('second').branch, readPlace('first').branch), true);
    assert.equal(isWithinBranch(readPlace('first').branch, readPlace('second').branch), false);
    assert.equal(readPlace('third').branch, readPlace('second').branch);
  });

  it('ends no branch at a jump that ends the outermost loop', () => {
    assert.equal(isReachedThrough('do { if (x) break; first; } while (second);'), true);
    assert.equal(isReachedThrough('name: do { if (x) break name; first; } while (second);'), true);
    assert.equal(isReachedThrough('do { if (x) continue; first; } while (second);'), false);
    assert.equal(isReachedThrough('name: do { do { if (x) continue name; first; } while (x); } while (second);'), false);
  });
});
