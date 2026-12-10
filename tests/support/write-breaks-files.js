import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// A script and a scenario whose scripted return breaks the schema of its call, with the stop each command names.
const BREAKS_SCRIPT = "export const meta = { name: 'check', description: 'd' };\nconst check = await agent('Check.', { label: 'check', schema: { type: 'object', properties: { pass: { type: 'boolean' } }, required: ['pass'] } });\nreturn { status: check.pass ? 'passed' : 'failed' };\n";
const BREAKS_SCENARIOS = "export default [{ name: 'no pass', respond: { check: { passed: true } } }];\n";
export const BREAKS_STOP = 'stopped at call 0 (label "check"): Key "check" of respond gives call 0 (label "check") an object that breaks the schema of the call at root: must have required property \'pass\'. Give it an object that passes the schema';

/**
 * Writes the script as `check.js` and its scenarios as `check.scenarios.js`.
 * @param {string} folder
 */
export async function writeBreaksFiles(folder) {
  await writeFile(join(folder, 'check.js'), BREAKS_SCRIPT);
  await writeFile(join(folder, 'check.scenarios.js'), BREAKS_SCENARIOS);
}
