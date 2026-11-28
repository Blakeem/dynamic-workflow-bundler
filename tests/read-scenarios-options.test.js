import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readScenariosOptions } from '../src/read-scenarios-options.js';

/**
 * @param {unknown} options
 * @param {string} message
 * @param {string[]} [extraKeys]
 */
function assertUsageError(options, message, extraKeys = undefined) {
  assert.throws(() => readScenariosOptions(options, 'run()', extraKeys), { name: 'UsageError', message });
}

describe('readScenariosOptions', () => {
  it('returns the script and the scenarios file', () => {
    assert.deepEqual(readScenariosOptions({ script: 'a.js', scenarios: 'a.scenarios.js' }, 'run()'), { script: 'a.js', scenarios: 'a.scenarios.js' });
  });

  it('takes each extra key and leaves it out of the result for the caller to read', () => {
    const options = { script: 'a.js', scenarios: 'a.scenarios.js', promptBudgets: {} };

    assert.deepEqual(readScenariosOptions(options, 'run()', ['promptBudgets']), { script: 'a.js', scenarios: 'a.scenarios.js' });
    assertUsageError(options, 'run() takes no option promptBudgets');
  });

  it('names the function in each message of options of another shape', () => {
    assertUsageError(null, 'run() takes an options object');
    assertUsageError(['a.js'], 'run() takes an options object');
    assertUsageError({ script: 'a.js', scenarios: 'a.scenarios.js', scenario: 'a' }, 'run() takes no option scenario', ['promptBudgets']);
    assertUsageError({ scenarios: 'a.scenarios.js' }, 'run() needs script, the path of a workflow script');
    assertUsageError({ script: '', scenarios: 'a.scenarios.js' }, 'run() needs script, the path of a workflow script');
    assertUsageError({ script: 'a.js' }, 'run() needs scenarios, the path of a scenarios file');
    assertUsageError({ script: 'a.js', scenarios: 3 }, 'run() needs scenarios, the path of a scenarios file');
  });
});
