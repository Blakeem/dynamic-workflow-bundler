import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BYTE_ORDER_MARK } from '../src/normalize-source-text.js';
import { parseSource, PARSE_OPTIONS } from '../src/parse-source.js';
import { readDeadAgentDirectives } from '../src/read-dead-agent-directives.js';
import { readRolePlaces } from '../src/read-roles.js';

const END_MISPLACED = 'The // @dead-agent-end comment is not alone on the line above a label';
const LOG_MISPLACED = 'The // @dead-agent-log comment is not alone on the line above a label';

/**
 * @param {string} text
 * @returns {import('../src/read-dead-agent-directives.js').DeadAgentDirectives}
 */
function readTextDirectives(text) {
  const comments = [];
  const program = parseSource(text, { ...PARSE_OPTIONS, onComment: comments });

  return readDeadAgentDirectives(comments, text, readRolePlaces(program));
}

/**
 * @param {string} text
 * @returns {[string, string, number][]} The rule, the message and the offset of each problem.
 */
function readProblems(text) {
  return readTextDirectives(text).problems.map(({ rule, message, offset }) => [rule, message, offset]);
}

describe('readDeadAgentDirectives', () => {
  it('reads the text after the directive word with the white space at both ends removed, for each label on the line below', () => {
    const text = "// @dead-agent-end   no review  \nconst calls = [{ label: 'review' }, { label: 'fix' }];\n";

    assert.deepEqual(readTextDirectives(text), {
      endTexts: new Map([['review', ['no review']], ['fix', ['no review']]]),
      logTexts: new Map(),
      problems: [],
    });
  });

  it('lets two comments on consecutive lines above one label both mark, and keeps each text of a role once in source order', () => {
    const text = "// @dead-agent-log review died\n// @dead-agent-end halted\n  // @dead-agent-end no review\nconst a = { label: 'review' };\n// @dead-agent-end halted\nconst b = { label: 'review' };\n";

    assert.deepEqual(readTextDirectives(text), {
      endTexts: new Map([['review', ['halted', 'no review']]]),
      logTexts: new Map([['review', ['review died']]]),
      problems: [],
    });
  });

  it('gives dead-agent-misplaced for a comment that shares its line with code, one with a blank line below it and one above a line with no label', () => {
    const shared = "const a = { label: 'review' }; // @dead-agent-end no review\n";
    const blank = "// @dead-agent-log review died\n\nconst a = { label: 'review' };\n";
    const noLabel = "// @dead-agent-end no review\nconst a = 1;\nconst b = { label: 'review' };\n";
    const lastLine = "const a = { label: 'review' };\n// @dead-agent-end no review";

    assert.deepEqual(readProblems(shared), [['dead-agent-misplaced', END_MISPLACED, shared.indexOf('//')]]);
    assert.deepEqual(readProblems(blank), [['dead-agent-misplaced', LOG_MISPLACED, 0]]);
    assert.deepEqual(readProblems(noLabel), [['dead-agent-misplaced', END_MISPLACED, 0]]);
    assert.deepEqual(readProblems(lastLine), [['dead-agent-misplaced', END_MISPLACED, lastLine.indexOf('//')]]);
    assert.deepEqual(readTextDirectives(shared).endTexts, new Map());
  });

  it('gives dead-agent-misplaced for a comment above a label property that gives no role', () => {
    const text = '// @dead-agent-end no review\nconst a = { label: name };\n';

    assert.deepEqual(readTextDirectives(text), {
      endTexts: new Map(),
      logTexts: new Map(),
      problems: [{ rule: 'dead-agent-misplaced', message: END_MISPLACED, offset: 0 }],
    });
  });

  it('skips only the lines of dead-agent comments alone, so another comment between gives dead-agent-misplaced', () => {
    const text = "// @dead-agent-end no review\n// @unreached never\nconst a = { label: 'review' };\n";

    assert.deepEqual(readProblems(text), [['dead-agent-misplaced', END_MISPLACED, 0]]);
  });

  it('gives dead-agent-no-text for a comment with no text, which marks nothing and lets a comment above it mark', () => {
    const text = "// @dead-agent-end no review\n// @dead-agent-log   \nconst a = { label: 'review' };\n";

    assert.deepEqual(readTextDirectives(text), {
      endTexts: new Map([['review', ['no review']]]),
      logTexts: new Map(),
      problems: [{ rule: 'dead-agent-no-text', message: 'The // @dead-agent-log comment gives no text', offset: text.indexOf('// @dead-agent-log') }],
    });
    assert.deepEqual(readProblems("// @dead-agent-end\nconst a = 1;\n").map(([rule]) => rule), ['dead-agent-misplaced', 'dead-agent-no-text']);
  });

  it('reads no other directive word and no block comment, and places a comment in a script with a byte order mark and a CRLF', () => {
    const text = `${BYTE_ORDER_MARK}// @dead-agent-ending x\n/* @dead-agent-end y */\n// @dead-agent-end z\r\nconst a = { label: 'review' };\n`;

    assert.deepEqual(readTextDirectives(text), { endTexts: new Map([['review', ['z']]]), logTexts: new Map(), problems: [] });
  });
});
