import { execFileSync } from 'node:child_process';

/**
 * @param {string} path An existing file or folder.
 * @returns {string} Its Windows short path, or '' on another platform. A path with no short name comes back
 *   as it is.
 */
export function readShortPath(path) {
  if (process.platform !== 'win32') return '';
  const command = `"for %I in ("${path}") do @echo %~sI"`;
  return execFileSync('cmd.exe', ['/d', '/s', '/c', command], { encoding: 'utf8', windowsVerbatimArguments: true }).trim();
}
