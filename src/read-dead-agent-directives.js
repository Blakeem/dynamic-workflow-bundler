import { listLineComments, readCommentLine, readRoleLabelsByLine } from './directive-place.js';
import { readPositionText } from './source-position.js';

const DEAD_AGENT_COMMENT = /^\s*@dead-agent-(end|log)(?=\s|$)/;

/**
 * @typedef {object} DeadAgentDirectiveProblem
 * @property {'dead-agent-misplaced' | 'dead-agent-no-text'} rule
 * @property {string} message
 * @property {number} offset The offset of the comment in the script.
 */

/**
 * @typedef {object} DeadAgentDirectives
 * @property {Map<string, string[]>} endTexts By each role that a `// @dead-agent-end` comment marks, the text of
 *   every such comment that marks one of its `label` properties, in source order, each once.
 * @property {Map<string, string[]>} logTexts By each role that a `// @dead-agent-log` comment marks, its texts, read
 *   as `endTexts` is read.
 * @property {DeadAgentDirectiveProblem[]} problems In source order.
 */

/**
 * @typedef {object} DeadAgentComment
 * @property {import('acorn').Comment} comment
 * @property {'end' | 'log'} kind
 * @property {string} text What follows the directive word, with the white space at both ends removed.
 * @property {{ line: number, isAlone: boolean }} commentLine
 */

/**
 * Reads the `// @dead-agent-end` and `// @dead-agent-log` comments of a workflow script. A comment marks each
 * `label` property that gives a role and whose key starts on the first line below it that is no line of another
 * such comment alone. A misplaced comment and a comment with no text mark nothing.
 * @param {import('acorn').Comment[]} comments The comments acorn reported for a parse of the script, in source order.
 * @param {string} text The text the script was parsed from.
 * @param {import('./read-roles.js').RolePlace[]} rolePlaces As readRolePlaces gives them.
 * @returns {DeadAgentDirectives}
 */
export function readDeadAgentDirectives(comments, text, rolePlaces) {
  const textsByKind = { end: new Map(), log: new Map() };
  const problems = [];
  const { positionText, markLength } = readPositionText(text);
  const roleLabelsByLine = readRoleLabelsByLine(rolePlaces, positionText, markLength);
  const deadAgentComments = listLineComments(comments, text).flatMap((comment) => readDeadAgentComment(comment, positionText, markLength));
  const aloneCommentLines = new Set(deadAgentComments.filter(({ commentLine }) => commentLine.isAlone).map(({ commentLine }) => commentLine.line));

  for (const { comment, kind, text: commentText, commentLine } of deadAgentComments) {
    const markedLabels = commentLine.isAlone ? readMarkedLabels(commentLine.line, aloneCommentLines, roleLabelsByLine) : [];
    const roleTexts = textsByKind[kind];

    if (markedLabels.length === 0) problems.push({ rule: 'dead-agent-misplaced', message: `The // @dead-agent-${kind} comment is not alone on the line above a label`, offset: comment.start });
    if (commentText === '') problems.push({ rule: 'dead-agent-no-text', message: `The // @dead-agent-${kind} comment gives no text`, offset: comment.start });
    if (markedLabels.length === 0 || commentText === '') continue;
    for (const { role } of markedLabels) {
      if (!roleTexts.has(role)) roleTexts.set(role, []);
      if (!roleTexts.get(role).includes(commentText)) roleTexts.get(role).push(commentText);
    }
  }

  return { endTexts: textsByKind.end, logTexts: textsByKind.log, problems };
}

/**
 * @param {import('acorn').Comment} comment A line comment that starts with `//`.
 * @param {string} positionText As readPositionText gives it.
 * @param {number} markLength As readPositionText gives it.
 * @returns {DeadAgentComment[]} The comment read as a dead-agent directive, or none for any other comment.
 */
function readDeadAgentComment(comment, positionText, markLength) {
  const match = DEAD_AGENT_COMMENT.exec(comment.value);

  if (match === null) return [];
  const kind = /** @type {'end' | 'log'} */ (match[1]);
  return [{ comment, kind, text: comment.value.slice(match[0].length).trim(), commentLine: readCommentLine(positionText, comment, markLength) }];
}

/**
 * @param {number} commentLine The line of a comment that is alone on it.
 * @param {Set<number>} aloneCommentLines The line of each dead-agent comment that is alone on it.
 * @param {Map<number, { role: string, valueOffset: number }[]>} roleLabelsByLine As readRoleLabelsByLine gives it.
 * @returns {{ role: string, valueOffset: number }[]} Each `label` property that gives a role and whose key starts on
 *   the first line below the comment that is no line of another dead-agent comment alone.
 */
function readMarkedLabels(commentLine, aloneCommentLines, roleLabelsByLine) {
  let markedLine = commentLine + 1;

  while (aloneCommentLines.has(markedLine)) markedLine += 1;
  return roleLabelsByLine.get(markedLine) ?? [];
}
