import { CONTRACT_RUNTIME_VERSION } from './contract.js';

/**
 * @typedef {object} SweepTarget One script, as `dwfb sweep` reports it.
 * @property {string} scenarios The scenarios file, as the target of the command names it.
 * @property {import('./sweep.js').SweepResult} result
 */

/**
 * @param {SweepTarget[]} sweepTargets In the order swept.
 * @param {boolean} isSuccess
 * @returns {object} The `--json` shape of `dwfb sweep`, which is part of the public interface.
 */
export function formatSweepJson(sweepTargets, isSuccess) {
  return {
    ok: isSuccess,
    runtime: CONTRACT_RUNTIME_VERSION,
    scripts: sweepTargets.map(formatScriptSweep),
  };
}

/**
 * @param {SweepTarget} sweepTarget
 * @returns {object}
 */
function formatScriptSweep({ scenarios, result }) {
  // The runtime is given once, at the top level.
  const { ok, script, runtime, ...scriptSweep } = result;

  return { ok, script, scenarios, ...scriptSweep };
}
