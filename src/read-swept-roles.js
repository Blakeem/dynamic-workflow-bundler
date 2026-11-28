import { PARSE_OPTIONS, parseSource } from './parse-source.js';
import { readCoverageDirectives } from './read-coverage-directives.js';
import { readDeadAgentDirectives } from './read-dead-agent-directives.js';
import { readRolePlaces } from './read-roles.js';
import { readThrowSites } from './read-throw-sites.js';
import { findPosition, readPositionText } from './source-position.js';

/**
 * @typedef {object} SweptRole A role that the sweep makes a call of dead.
 * @property {string} role
 * @property {number} line The line of the value of the first `label` property that gives the role.
 * @property {number} column
 * @property {string[]} endTexts The texts of the `// @dead-agent-end` comments that mark a `label` property of the
 *   role, in source order, each once.
 * @property {string[]} logTexts The texts of its `// @dead-agent-log` comments, read as `endTexts` is read.
 */

/**
 * @typedef {object} PlacedDirectiveProblem
 * @property {import('./read-dead-agent-directives.js').DeadAgentDirectiveProblem['rule']} rule
 * @property {string} message
 * @property {number} line The line of the comment.
 * @property {number} column
 */

/**
 * Reads the roles of a workflow script that a sweep makes a call of dead, with the dead-agent directives of each.
 * Each role that readRolePlaces gives is swept, in its order, apart from a role that a `// @unreached` comment
 * marks.
 * @param {string} text A script that breaks no rule of the contract, so it parses.
 * @returns {{ roles: string[], sweptRoles: SweptRole[], problems: PlacedDirectiveProblem[] }} `roles` holds every
 *   role, as readRoles gives them. `problems` holds each misplaced dead-agent comment and each with no text.
 */
export function readSweptRoles(text) {
  const comments = [];
  const program = parseSource(text, { ...PARSE_OPTIONS, onComment: comments });
  const { positionText, markLength } = readPositionText(text);
  const placeOffset = (offset) => findPosition(positionText, Math.max(0, offset - markLength));
  const rolePlaces = readRolePlaces(program);
  const { roleMarks } = readCoverageDirectives(program, comments, text, readThrowSites(program, text), rolePlaces);
  const { endTexts, logTexts, problems } = readDeadAgentDirectives(comments, text, rolePlaces);
  const sweptRoles = rolePlaces
    .filter(({ role }) => !roleMarks.has(role))
    .map(({ role, labels }) => ({ role, ...placeOffset(labels[0].valueOffset), endTexts: endTexts.get(role) ?? [], logTexts: logTexts.get(role) ?? [] }));

  return {
    roles: rolePlaces.map(({ role }) => role),
    sweptRoles,
    problems: problems.map(({ rule, message, offset }) => ({ rule, message, ...placeOffset(offset) })),
  };
}
