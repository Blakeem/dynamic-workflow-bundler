import { createInspection, isIndexShape } from './create-inspection.js';
import { isObject } from './is-object.js';
import { SIMULATE_OPTION_KEYS, simulate } from './simulate.js';
import { UsageError } from './usage-error.js';

/** @typedef {import('./create-inspection.js').Inspection} Inspection */

// Checked here as well as in simulate(), so that the message for an unknown key names inspect().
const INSPECT_OPTION_KEYS = new Set([...SIMULATE_OPTION_KEYS, 'call', 'child']);

/**
 * Runs one simulation as `simulate()` runs it, and gives its inspection: the events of the trace in order
 * with each call and child call summarized, with `call` that one call in full, or with `child` that one child
 * call in full. Writes and prints nothing.
 * Rejects with the UsageError of `simulate()` for each options value it rejects once `call` and `child` are
 * left out, and with a UsageError for an unknown key, for both `call` and `child`, for a `call` or a `child`
 * that is not a whole number of 0 or more, for a `call` that is not the index of a call of the trace, and for
 * a `child` that is not the index of a child call of the trace. A refused script gives its findings in `end`
 * and no call, whatever index `call` or `child` names.
 * @param {{ script: string, scenario?: import('./simulate.js').Scenario, call?: number, child?: number }} options
 *   `script` and `scenario` as `simulate()` takes them. `call` is the index of a call, from 0, and `child` the
 *   index of a child call, from 0.
 * @returns {Promise<Inspection>}
 */
export async function inspect(options = /** @type {{ script: string }} */ ({})) {
  /** @type {unknown} */
  let simulateOptions = options;
  /** @type {unknown} */
  let call;
  /** @type {unknown} */
  let child;

  // A value that is not an object reaches simulate() as it came, so that the rejection is simulate()'s.
  if (isObject(options)) {
    const unknownKey = Object.keys(options).find((key) => !INSPECT_OPTION_KEYS.has(key));
    if (unknownKey !== undefined) throw new UsageError(`inspect() takes no option ${unknownKey}`);
    // Read by name, as simulate() reads its options, so that an inherited script or scenario still reaches it.
    simulateOptions = { script: options.script, scenario: options.scenario };
    call = options.call;
    child = options.child;
    if (call !== undefined && child !== undefined) throw new UsageError('inspect() takes call or child, not both');
    if (call !== undefined && !isIndexShape(call)) {
      throw new UsageError('inspect() takes call as a whole number of 0 or more, the index of a call');
    }
    if (child !== undefined && !isIndexShape(child)) {
      throw new UsageError('inspect() takes child as a whole number of 0 or more, the index of a child call');
    }
  }
  const trace = await simulate(/** @type {{ script: string }} */ (simulateOptions));

  return createInspection(trace, call, child);
}
