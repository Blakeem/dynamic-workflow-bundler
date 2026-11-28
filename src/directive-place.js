import { findPosition } from './source-position.js';

// Acorn ends a line comment before the CR of a CRLF, and also at U+2028 or U+2029, where code can follow.
const LINE_END_REST = /^\r?$/;

/**
 * Whether a comment can be a directive: a line comment that starts with `//`.
 * @param {import('acorn').Comment} comment
 * @param {string} text The text the comment was parsed from.
 * @returns {boolean}
 */
export function isLineComment(comment, text) {
  // Acorn 8.19.0 reports a #! line at the start of the text as a Line comment.
  return comment.type === 'Line' && text.startsWith('//', comment.start);
}

/**
 * @param {import('acorn').Comment[]} comments The comments acorn reported for a parse of the text, in source order.
 * @param {string} text The text that was parsed.
 * @returns {import('acorn').Comment[]} Each comment that a directive can be, as isLineComment reads it.
 */
export function listLineComments(comments, text) {
  return comments.filter((comment) => isLineComment(comment, text));
}

/**
 * @param {import('./read-roles.js').RolePlace[]} rolePlaces As readRolePlaces gives them.
 * @param {string} positionText As readPositionText gives it.
 * @param {number} markLength As readPositionText gives it.
 * @returns {Map<number, { role: string, valueOffset: number }[]>} By line, each `label` property that gives a role
 *   and whose key starts on it, with the labels of one role in source order.
 */
export function readRoleLabelsByLine(rolePlaces, positionText, markLength) {
  const labelsByLine = new Map();

  for (const { role, labels } of rolePlaces) {
    for (const { keyOffset, valueOffset } of labels) {
      const { line } = findPosition(positionText, Math.max(0, keyOffset - markLength));
      if (!labelsByLine.has(line)) labelsByLine.set(line, []);
      labelsByLine.get(line).push({ role, valueOffset });
    }
  }
  return labelsByLine;
}

/**
 * Places a comment as readThrowSites places a throw site: at LF and at a lone CR, after a leading byte order mark.
 * @param {string} positionText As readPositionText gives it.
 * @param {import('acorn').Comment} comment
 * @param {number} markLength As readPositionText gives it.
 * @returns {{ line: number, isAlone: boolean, nextLine: { start: number, end: number } | null }} `nextLine`
 *   holds the offsets in `positionText` of the line below the comment, or null for a comment on the last line.
 */
export function readCommentLine(positionText, comment, markLength) {
  const start = comment.start - markLength;
  const end = comment.end - markLength;
  const lineStart = positionText.lastIndexOf('\n', start - 1) + 1;
  const lineBreak = positionText.indexOf('\n', end);
  const lineEnd = lineBreak === -1 ? positionText.length : lineBreak;
  const isAlone = positionText.slice(lineStart, start).trim() === '' && LINE_END_REST.test(positionText.slice(end, lineEnd));
  const nextLineBreak = lineBreak === -1 ? -1 : positionText.indexOf('\n', lineBreak + 1);
  const nextLine = lineBreak === -1 ? null : { start: lineBreak + 1, end: nextLineBreak === -1 ? positionText.length : nextLineBreak };

  return { line: findPosition(positionText, start).line, isAlone, nextLine };
}
