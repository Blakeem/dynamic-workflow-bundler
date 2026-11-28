import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isLineComment, listLineComments, readCommentLine, readRoleLabelsByLine } from '../src/directive-place.js';
import { BYTE_ORDER_MARK } from '../src/normalize-source-text.js';
import { parseSource, PARSE_OPTIONS } from '../src/parse-source.js';
import { readRolePlaces } from '../src/read-roles.js';
import { readPositionText } from '../src/source-position.js';

/**
 * @param {string} text
 * @returns {{ program: import('../src/syntax-tree.js').SyntaxNode, comments: import('acorn').Comment[] }}
 */
function parseText(text) {
  const comments = [];
  const program = parseSource(text, { ...PARSE_OPTIONS, onComment: comments });

  return { program, comments };
}

describe('isLineComment', () => {
  it('reads a line comment that starts with //, and no block comment or #! line', () => {
    const text = "#!/usr/bin/env node\n/* block */\n// line\n";
    const { comments } = parseText(text);

    assert.deepEqual(comments.map((comment) => isLineComment(comment, text)), [false, false, true]);
  });
});

describe('listLineComments', () => {
  it('keeps each line comment that starts with //, and drops a block comment and a #! line', () => {
    const text = "#!/usr/bin/env node\n/* block */\n// line\nconst a = 1; // after\n";
    const { comments } = parseText(text);

    assert.deepEqual(listLineComments(comments, text).map(({ value }) => value), [' line', ' after']);
  });
});

describe('readRoleLabelsByLine', () => {
  it('maps each line to the label properties whose key starts on it, after a byte order mark', () => {
    const text = `${BYTE_ORDER_MARK}const a = { label: 'review' };\nconst b = [{ label: 'fix' }, { label: 'review' }];\n`;
    const { program } = parseText(text);
    const { positionText, markLength } = readPositionText(text);
    const labelsByLine = readRoleLabelsByLine(readRolePlaces(program), positionText, markLength);

    assert.deepEqual([...labelsByLine], [
      [1, [{ role: 'review', valueOffset: text.indexOf("'review'") }]],
      [2, [{ role: 'review', valueOffset: text.lastIndexOf("'review'") }, { role: 'fix', valueOffset: text.indexOf("'fix'") }]],
    ]);
  });
});

describe('readCommentLine', () => {
  it('gives the line of a comment, whether it is alone on it, and the offsets of the line below', () => {
    const text = "// alone\r\nconst a = 1; // shared\n  // indented\nlast;";
    const { comments } = parseText(text);
    const { positionText, markLength } = readPositionText(text);
    const [alone, shared, indented] = comments.map((comment) => readCommentLine(positionText, comment, markLength));

    assert.deepEqual(alone, { line: 1, isAlone: true, nextLine: { start: 10, end: 32 } });
    assert.deepEqual([shared.line, shared.isAlone], [2, false]);
    assert.deepEqual([indented.line, indented.isAlone, indented.nextLine], [3, true, { start: 47, end: 52 }]);
  });

  it('gives no line below a comment on the last line', () => {
    const text = 'a;\n// last';
    const { comments } = parseText(text);
    const { positionText, markLength } = readPositionText(text);

    assert.deepEqual(readCommentLine(positionText, comments[0], markLength), { line: 2, isAlone: true, nextLine: null });
  });
});
