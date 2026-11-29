// On Node.js 24.22.1 the structuredClone that gives a respond or children function its copies runs out of stack
// between 1,200 and 1,300 levels, the shallowest of the simulator's copies. The limit leaves stack for the script.
export const NESTING_LIMIT = 1000;
/** How a stop message names a value that nests past NESTING_LIMIT, after a verb such as `nests`. */
export const NESTING_LIMIT_TEXT = `deeper than the ${NESTING_LIMIT} levels that the simulator can copy`;

/**
 * Walks the value with a list in place of the call stack, so a value of any depth cannot overflow the stack.
 * @param {unknown} value A value that findNonJsonValue() finds no cycle in.
 * @returns {boolean} True when an object or an array sits more than NESTING_LIMIT levels deep, the value itself
 *   at level 1.
 */
export function isNestedTooDeep(value) {
  const pending = [{ item: value, level: 1 }];

  while (pending.length > 0) {
    const { item, level } = pending.pop();

    if (item === null || typeof item !== 'object') continue;
    if (level > NESTING_LIMIT) return true;
    for (const field of Object.values(item)) pending.push({ item: field, level: level + 1 });
  }
  return false;
}
