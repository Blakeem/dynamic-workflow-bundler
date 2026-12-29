/**
 * @param {string} name A script of the temporary folder.
 * @returns {string} A scenarios file whose first scenario saves another text over the script as its call is answered.
 */
export function formatSavingScenarios(name) {
  const savedText = "export const meta = { name: 'later', description: 'd' };\nawait agent('Audit.', { label: 'audit' });\nreturn { status: 'audited' };\n";

  return [
    "import { writeFileSync } from 'node:fs';",
    `const saveScript = () => { writeFileSync(new URL('./${name}.js', import.meta.url), ${JSON.stringify(savedText)}); return 'ok'; };`,
    "export default [{ name: 'a', respond: { work: saveScript, audit: 'ok' } }, { name: 'b', respond: { '': 'ok' } }];",
    '',
  ].join('\n');
}
