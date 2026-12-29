import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { findNestedFile } from '../src/find-nested-file.js';

describe('findNestedFile', () => {
  const FOLDER = resolve('/w');

  it('gives the entry that is a folder above the path, and the entry that has the path as a folder above it', () => {
    const outer = { file: join(FOLDER, 'docs', 'review'), label: 'outer' };
    const inner = { file: join(FOLDER, 'dist', 'a', 'b.js'), label: 'inner' };

    assert.equal(findNestedFile([inner, outer], join(FOLDER, 'docs', 'review', 'deep', 'b.md')), outer);
    assert.equal(findNestedFile([outer, inner], join(FOLDER, 'dist', 'a')), inner);
  });

  it('ignores letter case', () => {
    const outer = { file: join(FOLDER, 'Docs', 'Review') };
    assert.equal(findNestedFile([outer], join(FOLDER, 'docs', 'review', 'b.md')), outer);
  });

  it('gives undefined for the path itself, and for a path that only starts with the same text', () => {
    const file = join(FOLDER, 'dist', 'a');
    assert.equal(findNestedFile([{ file }], file), undefined);
    assert.equal(findNestedFile([{ file }], join(FOLDER, 'dist', 'ab.js')), undefined);
    assert.equal(findNestedFile([{ file: join(FOLDER, 'dist', 'ab.js') }], file), undefined);
  });
});
