import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { build } from 'dynamic-workflow-bundler';
import { OUT_OF_STACK_DEPTH } from './nest-value.js';

const START_DEPTH = 1000;
const DEPTH_STEP = 50;

/**
 * @param {number} depth
 * @returns {string} An entry that returns a ternary nested `depth` deep.
 */
function createDeepTernaryEntry(depth) {
  return `export const meta = { name: "p", description: "d" };\nconst t = ${'1 ? '.repeat(depth)}1${' : 1'.repeat(depth)};\nreturn t;\n`;
}

/**
 * Writes the shallowest entry of the search whose build has a finding. V8's compile overflows on a shallower
 * ternary than acorn's parse, and acorn reads deeper in a process that has run it before, so no one depth
 * sits between the two on every run. A probe on Node.js 24.22.1 saw a new process parse 2,600 levels and not
 * 3,000, and a process that had built shallower ternaries parse 5,000 and not 5,500.
 * @param {string} entry The path of the entry file to write.
 */
export async function writeCompileOverflowEntry(entry) {
  const out = join(dirname(entry), 'out.js');

  for (let depth = START_DEPTH; depth <= OUT_OF_STACK_DEPTH; depth += DEPTH_STEP) {
    await writeFile(entry, createDeepTernaryEntry(depth));
    if ((await build({ entry, out, write: false })).findings.length > 0) return;
  }
  throw new Error(`A build of a ternary nested ${OUT_OF_STACK_DEPTH} deep has no finding`);
}
