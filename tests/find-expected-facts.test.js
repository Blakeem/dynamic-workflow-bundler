import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RUNTIME_GLOBAL_NAMES } from '../src/contract.js';
import { findExpectedFacts } from '../src/find-expected-facts.js';

describe('findExpectedFacts', () => {
  it('throws an Error that is no UsageError for a trace that ends otherwise or returns no probe report', () => {
    const ends = [
      { kind: 'threw', name: 'Error', message: 'x', frames: [] },
      { kind: 'returned', value: { probe: 'other', version: 1, facts: {} } },
      { kind: 'returned', value: null },
    ];

    for (const end of ends) {
      assert.throws(() => findExpectedFacts({ script: 'probes/runtime-probe.js', end }), (error) => {
        assert.equal(error.name, 'Error');
        assert.equal(error.message, `The simulation of the probe script probes/runtime-probe.js ended as ${end.kind} with no probe report, which is a defect in dynamic-workflow-bundler`);
        return true;
      });
    }
  });

  it('replaces the text of globals: own names in place and keeps every other fact', () => {
    const facts = { first: 'ok: 1', 'globals: own names': 'ok: Node,Names', last: 'ok: 2' };
    const expectedFacts = findExpectedFacts({ script: 'p.js', end: { kind: 'returned', value: { probe: 'dwfb-runtime-probe', version: 1, facts } } });

    assert.deepEqual(Object.entries(expectedFacts), [['first', 'ok: 1'], ['globals: own names', `ok: ${[...RUNTIME_GLOBAL_NAMES].sort().join(',')}`], ['last', 'ok: 2']]);
  });
});
