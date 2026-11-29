import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { cover, map, snapshot, sweep } from 'dynamic-workflow-bundler';

const META = "export const meta = { name: 'docs-review', description: 'd' };\n";
const REVIEW_LINES = [
  "const review = await agent(`Review ${docs.text}`, { label: 'review:docs' });",
  "if (review === 'fail') throw new Error('The review failed');",
  "return { status: docs.ok ? 'done' : 'empty' };",
  '',
];
const CHILD_BODY = ["const docs = await workflow('gather-docs', { topic: args.topic });", ...REVIEW_LINES].join('\n');
const VALUE_BODY = ["const docs = { ok: true, text: 'the docs' };", ...REVIEW_LINES].join('\n');
const SCENARIOS_TEXT = `export default [
  { name: 'passes', args: { topic: 't' }, respond: { review: 'pass' }, children: { 'gather-docs': { returns: { ok: true, text: 'the docs' } } } },
  { name: 'fails', expect: 'threw', args: { topic: 't' }, respond: { review: 'fail' }, children: { 'gather-docs': { returns: { ok: true, text: 'the docs' } } } },
];
`;
const COMMANDS = { map, snapshot, cover, sweep };

const folder = await mkdtemp(join(tmpdir(), 'dwfb-child-parity-'));
await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
after(async () => {
  await rm(folder, { recursive: true, force: true });
});

/**
 * Runs a command on each script body at one path, since a result names the path of its script.
 * @param {(options: { script: string, scenarios: string }) => Promise<unknown>} command
 * @param {string} name
 * @param {string[]} bodies Each script after its meta statement.
 * @returns {Promise<unknown[]>} The result for each body, in order.
 */
async function runEachBody(command, name, bodies) {
  const options = { script: join(folder, `${name}.js`), scenarios: join(folder, `${name}.scenarios.js`) };
  const results = [];

  await writeFile(options.scenarios, SCENARIOS_TEXT);
  for (const body of bodies) {
    await writeFile(options.script, `${META}${body}`);
    results.push(await command(options));
  }
  return results;
}

describe('a child call and an agent call', () => {
  for (const [name, command] of Object.entries(COMMANDS)) {
    it(`give the ${name}() of the same script with the child call replaced by its value`, async () => {
      const [withChild, withValue] = await runEachBody(command, name, [CHILD_BODY, VALUE_BODY]);

      assert.deepEqual(withChild, withValue);
    });
  }
});
