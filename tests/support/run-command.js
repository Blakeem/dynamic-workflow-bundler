import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

const COMMAND = fileURLToPath(new URL('../../bin/dwfb.js', import.meta.url));

/**
 * @param {string[]} args
 * @param {string} [cwd]
 * @param {number} [timeout] Milliseconds before the command is killed, which leaves `status` null.
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
export function runCommand(args, cwd = process.cwd(), timeout = undefined) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [COMMAND, ...args], { cwd, encoding: 'utf8', timeout });
  return { status, stdout, stderr };
}

/**
 * Runs the command with a reader that closes the pipe of one output stream before the command writes to it.
 * @param {string[]} args
 * @param {string} cwd
 * @param {'stdout' | 'stderr'} closedName
 * @returns {Promise<{ status: number | null, openText: string }>} `openText` is the text of the other output stream.
 */
export async function runCommandWithClosedPipe(args, cwd, closedName) {
  const child = spawn(process.execPath, [COMMAND, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  const openStream = closedName === 'stdout' ? child.stderr : child.stdout;
  child[closedName].destroy();
  const [openText, [status]] = await Promise.all([text(openStream), once(child, 'close')]);
  return { status, openText };
}
