import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { listNewLogLines } from '../src/list-new-log-lines.js';

describe('listNewLogLines', () => {
  it('gives each line of the sweep logs, in order, that no line of the own logs removes', () => {
    assert.deepEqual(listNewLogLines(['start', 'end'], ['start', 'dead', 'end', 'late']), ['dead', 'late']);
    assert.deepEqual(listNewLogLines([], ['a', 'b']), ['a', 'b']);
    assert.deepEqual(listNewLogLines(['a', 'b'], []), []);
  });

  it('removes one equal line per own line, so a line the own logs hold once and the sweep logs twice is new once', () => {
    assert.deepEqual(listNewLogLines(['retry'], ['retry', 'retry']), ['retry']);
    assert.deepEqual(listNewLogLines(['retry', 'retry'], ['retry']), []);
  });

  it('compares lines as written', () => {
    assert.deepEqual(listNewLogLines(['Dead'], ['dead', 'Dead ']), ['dead', 'Dead ']);
  });
});
