import { PARSE_OPTIONS, parseSource } from '../src/parse-source.js';
import { readMetaValue } from '../src/read-meta-value.js';

/**
 * @param {string} text A script that breaks no rule of the contract.
 * @returns {string} The `name` of its meta object, which the meta-name-invalid rule makes a string.
 */
export function readScriptName(text) {
  const meta = readMetaValue(parseSource(text, PARSE_OPTIONS));

  return /** @type {string} */ (meta?.name);
}
