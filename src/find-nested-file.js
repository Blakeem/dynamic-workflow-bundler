import { sep } from 'node:path';

/**
 * @template {{ file: string }} T
 * @param {T[]} realFiles Each with a real path, in the order the command adds them.
 * @param {string} file A real path.
 * @returns {T | undefined} The first entry whose file has `file` as a folder above it or is itself a folder above
 *   `file`, in any letter case, since checkConfig refuses two paths that differ only in letter case on every platform.
 */
export function findNestedFile(realFiles, file) {
  const fileKey = file.toLowerCase();

  return realFiles.find((realFile) => {
    const realFileKey = realFile.file.toLowerCase();
    return realFileKey.startsWith(`${fileKey}${sep}`) || fileKey.startsWith(`${realFileKey}${sep}`);
  });
}
