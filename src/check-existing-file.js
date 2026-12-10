import { readFile, stat } from 'node:fs/promises';
import { MISSING_FILE_CODES } from './missing-file-codes.js';
import { READ_BYTE_LIMIT } from './read-byte-limit.js';
import { UsageError } from './usage-error.js';

/**
 * Throws a UsageError for an existing file at `out` whose text is not of a file that the command writes, so that
 * a mistyped `out` cannot replace another file.
 * @param {string} outFile The absolute path of `out`, which checkOutPath accepted.
 * @param {(text: string) => boolean} isReplaceable Reads no disk. True for the text of a file that the command
 *   writes, which is never larger than READ_BYTE_LIMIT.
 * @param {string} refusal The message of the UsageError.
 */
export async function checkExistingFile(outFile, isReplaceable, refusal) {
  let outStats = null;

  try {
    outStats = await stat(outFile);
  } catch (error) {
    if (MISSING_FILE_CODES.has(error.code)) return;
    throw error;
  }
  // A file larger than READ_BYTE_LIMIT is not one the command wrote, so it is not read.
  if (outStats.size <= READ_BYTE_LIMIT && isReplaceable(await readFile(outFile, 'utf8'))) return;
  throw new UsageError(refusal);
}
