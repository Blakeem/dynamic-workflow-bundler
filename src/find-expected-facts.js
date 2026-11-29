import { RUNTIME_GLOBAL_NAMES } from './contract.js';
import { isProbeReport } from './probe-script.js';

// The simulator's global object holds the names of the running Node, so this fact takes the runtime's names.
const OWN_NAMES_FACT = 'globals: own names';

/**
 * Reads no disk. Throws an Error, and no UsageError, for a trace that does not return a probe report, since the
 * package ships the probe script.
 * @param {import('./simulate.js').Trace} trace A simulation of the probe script.
 * @returns {Record<string, string>} The facts of the trace, in the order the script gives them, with the text of
 *   `globals: own names` that the runtime's own global names give.
 */
export function findExpectedFacts(trace) {
  const { end } = trace;

  if (end.kind !== 'returned' || !isProbeReport(end.value)) {
    throw new Error(`The simulation of the probe script ${trace.script} ended as ${end.kind} with no probe report, which is a defect in dynamic-workflow-bundler`);
  }
  return { ...end.value.facts, [OWN_NAMES_FACT]: `ok: ${[...RUNTIME_GLOBAL_NAMES].sort().join(',')}` };
}
