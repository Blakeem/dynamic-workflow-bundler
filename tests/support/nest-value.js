// A recursive walk of the running Node runs out of stack a few thousand levels down, well before this depth.
export const OUT_OF_STACK_DEPTH = 20000;

/**
 * @param {number} depth
 * @returns {Record<string, unknown>} A plain object that nests `depth` objects under the key `a`, with 1 at the bottom.
 */
export function nestValue(depth) {
  let value = { a: 1 };

  for (let level = 1; level < depth; level += 1) value = { a: value };
  return value;
}
