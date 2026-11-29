import { checkExistingFile } from './check-existing-file.js';
import { isBuiltScript } from './is-built-script.js';

/**
 * Throws a UsageError for an existing file at `out` that is no built script, so that a mistyped `out` cannot
 * replace a hand-written file.
 * @param {string} outFile The absolute path of `out`, which checkOutPath accepted.
 * @param {string} out The path as the caller gave it.
 * @param {boolean} banner Whether the build writes the banner line.
 */
export async function checkExistingScript(outFile, out, banner) {
  const refusal = `The out file ${out} exists and is no script that dwfb build wrote ${banner ? 'with a banner' : 'with no banner'}, so remove the file or name another one`;

  // The build writes no script larger than READ_BYTE_LIMIT, which checkExistingFile relies on.
  await checkExistingFile(outFile, (text) => isBuiltScript(text, banner), refusal);
}
