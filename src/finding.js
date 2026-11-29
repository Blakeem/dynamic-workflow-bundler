import { formatHiddenCharacters } from './format-hidden-characters.js';
import { findPosition } from './source-position.js';

/**
 * @typedef {object} Finding
 * @property {string} rule The rule id.
 * @property {string} message What is wrong, with no closing period. Each character a terminal does not show
 *   reads as its JavaScript escape, such as \u{200D}.
 * @property {string} fix How to fix it, with no closing period.
 * @property {string} file The source or workflow script that breaks the rule, or the built script for script-stale. A source's
 *   path is a real path until the build reports it.
 * @property {number} line 1-based.
 * @property {number} column 1-based.
 */

// A source larger than dwfb reads would also build a script larger than the runtime reads.
const SCRIPT_SIZE_FIX = 'Pass long text through args, or move part of the work into a workflow that the script runs with workflow()';

/**
 * How to fix the finding of each rule that a source or a workflow script breaks. A rule whose fix depends on
 * the name its finding reports maps each such name to its fix, and every other name to `default`.
 * @type {Readonly<Record<string, string | Readonly<Record<string, string>>>>}
 */
export const FIXES = Object.freeze({
  'syntax-error': 'Correct the syntax',
  'source-too-deep': 'Split the nested code into named constants or functions',
  'meta-not-first': 'Make export const meta = { ... } the first statement',
  'meta-not-alone': 'Start it on the next line',
  'meta-reads-import': 'Write the value into the meta statement, since the built script declares imported names after it',
  'entry-export': 'Move the export into a module',
  'import-not-relative': 'Import a source file by a path that starts with ./ or ../',
  'import-not-default': 'Import a text file or a JSON file with a default import, as in import prompt from \'./prompt.md\'',
  'import-attribute-unknown': 'Use no attribute other than type, with the value text or json',
  'import-ending-unknown': 'Give the file the ending .js, .mjs or .json, or add with { type: \'text\' } to import it as a string',
  'import-not-found': 'Correct the path or create the file',
  'import-kind-conflict': 'Give every import of the file the same type attribute, or none',
  'json-invalid': 'Correct the JSON',
  'include-not-found': 'Correct the path or create the file',
  'include-misplaced': 'Put the // @include directive alone on its line at the top level of the entry, below the meta statement',
  'include-twice': 'Name each part in one // @include directive, name no part that is the entry, and import no part as a module',
  'source-encoding-invalid': 'Save the file as UTF-8',
  'source-too-large': SCRIPT_SIZE_FIX,
  'part-not-plain': 'Make the part a list of complete statements with no import and no export',
  'statement-crosses-part': 'End the statement on the line above, such as with a semicolon, so that each part holds complete statements',
  'import-not-exported': 'Import a name that the module exports',
  'import-cycle': 'Move the code that the modules share into a module that imports none of them',
  'import-dynamic': 'Replace it with a static import in a source file, and build the script from its source',
  'import-meta': 'Remove import.meta, since a workflow script has no module URL',
  'export-not-constant': 'Export a const, and keep state that changes in an exported object or function',
  'export-from': 'Import the names, then export them',
  'module-top-level-await': 'Move it into a function, or into the entry',
  'module-top-level-return': 'Move it into a function, or into the entry',
  'module-top-level-this': 'Use undefined in its place, or move it into a function',
  'module-top-level-arguments': 'Read the values as named parameters, or move the code into a function',
  'module-direct-eval': 'Replace the eval call with code, since in the built script it can read the entry\'s names',
  'module-reads-entry-name': 'Rename the entry\'s declaration, since an ES module would read the global of that name',
  'reserved-name': 'Rename it, since the build reserves that name',
  'script-too-large': SCRIPT_SIZE_FIX,
  'meta-not-literal': 'Write the value as a literal, such as a string, a number, or an array or object of literals, and rename a key named __proto__, constructor or prototype',
  'meta-name-invalid': 'Give meta a name that is a string of 1 or more characters',
  'meta-description-invalid': 'Give meta a description that is a string of 1 or more characters',
  'script-export': 'Remove the export, since a workflow script exports meta alone',
  'script-import': 'Write the imported code into the script, or build the script from its source',
  'await-using': 'Release the resource with await in a finally block',
  'runtime-reserved-name': 'Rename it, since the runtime reserves names that start with __wRg$',
  'clock-unavailable': 'Pass the time through args, or stamp the result after the workflow returns',
  'random-unavailable': 'Pass random values through args, or derive them from a value in args',
  'eval-unavailable': 'Write the code into the script in place of the string',
  'schema-api-refused': 'Move the keyword under a property',
  'end-states-misplaced': 'Put it alone on the line above a const that declares one name, with no destructuring, whose value is an object literal or an array literal of 1 or more strings, each of 1 or more characters and written as a string literal or a template literal with no ${...}',
  'unreached-misplaced': 'Put it alone on the line above the line that holds the new keyword of a throw new <Name>(...) statement or the label key of a role, or remove it',
  'unreached-no-reason': 'Write the reason after it, as in // @unreached <reason>',
  'role-unreached': 'Add a scenario whose simulation makes a call of the role, or put // @unreached <reason> on the line above its label, with the label on a line that holds no throw site',
  'role-reached': 'Remove the comment',
  'throw-site-unreached': 'Add a scenario whose simulation ends with its error, or put // @unreached <reason> on the line above it',
  'throw-site-reached': 'Remove the comment',
  'end-state-unreached': 'Add a scenario whose simulation ends in it, or remove it from the constant',
  'phase-unreached': 'Add a scenario with a call under it, or remove it from meta.phases',
  'phase-unlisted': 'Add the phase to meta.phases, or correct the title that the script gives',
  'dead-agent-misplaced': 'Put it alone on the line above the line that holds the label key of a role, with only other // @dead-agent-end and // @dead-agent-log comment lines between, or remove it',
  'dead-agent-no-text': 'Add the text that the script shows when an agent of the role dies',
  'dead-agent-unmarked': 'Put // @dead-agent-end <text> or // @dead-agent-log <text> on the line above its label, with a text that the end text or a new log line of the sweep simulation holds when an agent of the role dies',
  'dead-agent-untested': 'Add a scenario whose simulation makes such a call',
  'dead-agent-diverged': 'Make the respond and the children of the scenario give each simulation the same returns and child outcomes, such as with no count kept at the top level of the scenarios file',
  'dead-agent-stopped': 'Change the scenario so that this simulation ends, such as with a scripted return for a call or a child outcome for a child call that only a dead agent leads to',
  'dead-agent-end-missing': 'Make the script end with that text when an agent of the role dies, or change the comment',
  'dead-agent-log-missing': 'Make the script log a line with that text when an agent of the role dies, or change the comment',
  'global-undefined': Object.freeze({
    meta: 'Copy the values the body needs into a constant of another name',
    arguments: 'Read it only inside a function that is not an arrow function',
    default: 'Declare the name, or pass the value through args',
  }),
});

/**
 * @param {string} rule
 * @param {string} message
 * @param {string} file Kept as it is, since a program reads it as a path.
 * @param {string} text The text of `file` as an editor shows its lines, which the offset indexes.
 * @param {number} offset
 * @param {string | null} [name] The name the finding reports, for a rule whose fix depends on it.
 * @returns {Finding}
 */
export function createFinding(rule, message, file, text, offset, name = null) {
  return createPlacedFinding(rule, message, file, findPosition(text, offset), name);
}

/**
 * Gives a finding as createFinding does, at a place that is already counted.
 * @param {string} rule
 * @param {string} message
 * @param {string} file Kept as it is, since a program reads it as a path.
 * @param {{ line: number, column: number }} place 1-based.
 * @param {string | null} [name] The name the finding reports, for a rule whose fix depends on it.
 * @returns {Finding}
 */
export function createPlacedFinding(rule, message, file, { line, column }, name = null) {
  return { rule, message: formatHiddenCharacters(message), fix: readFix(rule, name), file, line, column };
}

/**
 * @param {string} rule
 * @param {string | null} name
 * @returns {string}
 */
function readFix(rule, name) {
  const ruleFix = Object.hasOwn(FIXES, rule) ? FIXES[rule] : undefined;
  if (ruleFix === undefined) throw new Error(`FIXES holds no fix for the rule ${rule}`);
  if (typeof ruleFix === 'string') return ruleFix;
  // Object.hasOwn keeps a name such as constructor from reading a property of Object.prototype.
  return name !== null && Object.hasOwn(ruleFix, name) ? ruleFix[name] : ruleFix.default;
}
