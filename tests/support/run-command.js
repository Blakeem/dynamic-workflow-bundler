import { spawnSync } from 'node:child_process';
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
