import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inspect, simulate } from 'dynamic-workflow-bundler';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { isObject } from '../src/is-object.js';
import { formatRealDisplayPath } from '../src/real-path.js';
import { SCENARIOS } from './fixtures/simulate/scenarios.js';
import { findSimulateFixture } from './support/find-simulate-fixture.js';

const PLANS_GROUP = { index: 0, kind: 'parallel', items: 3, stage: 0, stages: 1 };

/**
 * @param {string} name
 * @returns {Promise<{ script: string, runtime: string }>} The script and runtime an inspection of the fixture
 *   names.
 */
async function createHead(name) {
  return { script: await formatRealDisplayPath(findSimulateFixture(name)), runtime: CONTRACT_RUNTIME_VERSION };
}

/**
 * @param {Promise<unknown>} promise
 * @returns {Promise<unknown>} What the promise rejected with.
 */
async function findRejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail('The promise did not reject');
}

describe('inspect', () => {
  it('gives the events of one simulation in order', async () => {
    const inspection = await inspect({ script: findSimulateFixture('parallel-plans'), scenario: SCENARIOS.plansAnswered });
    const createPlanEvent = (index, part) => ({
      kind: 'call',
      index,
      label: `plan ${part}`,
      phase: 'Plan',
      group: { ...PLANS_GROUP, item: index },
      promptLength: `Plan the ${part}`.length,
      returnedType: 'string',
      returnedLength: `plan for plan ${part}`.length,
    });

    assert.deepEqual(inspection, {
      ...(await createHead('parallel-plans')),
      scenario: 'every plan answered',
      end: { kind: 'returned', value: ['plan for plan parser', 'plan for plan loader', 'plan for plan writer'] },
      callCount: 3,
      events: [
        { kind: 'phase', title: 'Plan' },
        createPlanEvent(0, 'parser'),
        createPlanEvent(1, 'loader'),
        createPlanEvent(2, 'writer'),
        { kind: 'log', text: 'plans: 3' },
      ],
    });
  });

  it('gives one call in full', async () => {
    const inspection = await inspect({ script: findSimulateFixture('review-loop'), scenario: SCENARIOS.reviewFailThenPass, call: 2 });
    const opts = { label: 'review', schema: { type: 'object', properties: { verdict: { type: 'string' } }, required: ['verdict'] } };

    assert.deepEqual(inspection, {
      ...(await createHead('review-loop')),
      scenario: 'fail then pass',
      end: { kind: 'returned', value: { status: 'passed', round: 2 } },
      callCount: 3,
      call: { index: 2, label: 'review', phase: null, group: null, opts, prompt: 'Review round 2: the draft', returned: { verdict: 'pass' } },
    });
  });

  it('gives the events of a simulation when call is undefined', async () => {
    const inspection = await inspect({ script: findSimulateFixture('review-loop'), scenario: SCENARIOS.reviewFailThenPass, call: undefined });

    assert.deepEqual(inspection.events.map((event) => event.label), ['draft', 'review', 'review']);
  });

  it('gives a refused script its findings and no event, with or without call', async () => {
    const script = findSimulateFixture('no-meta');
    const inspection = await inspect({ script });

    assert.deepEqual([inspection.end.kind, inspection.callCount, inspection.events], ['refused', 0, []]);
    assert.ok(inspection.end.findings.length > 0);
    assert.deepEqual(await inspect({ script, call: 0 }), inspection);
  });

  it('rejects a call that is not a whole number of 0 or more before the simulation runs', async () => {
    let respondRan = false;
    const scenario = { respond: () => { respondRan = true; return 'any'; } };

    for (const call of ['1', null, -1, 1.5, Number.NaN]) {
      await assert.rejects(inspect({ script: findSimulateFixture('review-loop'), scenario, call }), {
        name: 'UsageError',
        message: 'inspect() takes call as a whole number of 0 or more, the index of a call',
      }, String(call));
    }
    assert.equal(respondRan, false);
  });

  it('rejects a call the simulation did not make', async () => {
    await assert.rejects(inspect({ script: findSimulateFixture('review-loop'), scenario: SCENARIOS.reviewFailThenPass, call: 3 }), {
      name: 'UsageError',
      message: 'The simulation made 3 calls, so name a call from 0 to 2',
    });
  });

  it('rejects each options value that simulate() rejects with the same error, with or without call', async () => {
    const script = findSimulateFixture('review-loop');
    const rejectedOptions = [null, [script], script, {}, { script: '' }, { script, scenario: 5 }, { script, scenario: { names: [] } }, { script, scenario: SCENARIOS.respondThrows }];

    for (const options of rejectedOptions) {
      const simulateError = await findRejection(simulate(options));

      assert.equal(simulateError.name, 'UsageError', JSON.stringify(options));
      assert.deepEqual(await findRejection(inspect(options)), simulateError);
      if (isObject(options)) assert.deepEqual(await findRejection(inspect({ ...options, call: 0 })), simulateError);
    }
  });

  it('gives a child call as an event, and with child that child call in full', async () => {
    const options = { script: findSimulateFixture('docs'), scenario: SCENARIOS.docsGathered };
    const outcome = { kind: 'returned', value: { pages: ['intro', 'api'] } };
    const head = { ...(await createHead('docs')), scenario: 'docs gathered', end: { kind: 'returned', value: { pages: 2 } }, callCount: 0 };

    assert.deepEqual(await inspect(options), {
      ...head,
      events: [{ kind: 'child', index: 0, name: 'gather-docs', scriptPath: null, outcomeType: 'returned', returnedType: 'object', returnedLength: null, thrown: null }],
    });
    assert.deepEqual(await inspect({ ...options, child: 0 }), {
      ...head,
      childCall: { index: 0, name: 'gather-docs', scriptPath: null, args: { topic: 'parsers' }, outcome },
    });
  });

  it('rejects a child that is not a whole number of 0 or more, and both call and child, before the simulation runs', async () => {
    let respondRan = false;
    const scenario = { respond: () => { respondRan = true; return 'any'; } };
    const script = findSimulateFixture('review-loop');

    for (const child of ['1', null, -1, 1.5]) {
      await assert.rejects(inspect({ script, scenario, child }), {
        name: 'UsageError',
        message: 'inspect() takes child as a whole number of 0 or more, the index of a child call',
      }, String(child));
    }
    await assert.rejects(inspect({ script, scenario, call: 0, child: 0 }), { name: 'UsageError', message: 'inspect() takes call or child, not both' });
    assert.equal(respondRan, false);
  });

  it('rejects a child the simulation did not make', async () => {
    await assert.rejects(inspect({ script: findSimulateFixture('docs'), scenario: SCENARIOS.docsGathered, child: 1 }), {
      name: 'UsageError',
      message: 'The simulation made 1 child call, so the one child call is 0',
    });
  });

  it('rejects an unknown key, naming inspect()', async () => {
    await assert.rejects(inspect({ script: findSimulateFixture('review-loop'), calls: 1 }), { name: 'UsageError', message: 'inspect() takes no option calls' });
  });

  it('reads an inherited script, scenario and call, as simulate() reads its options', async () => {
    const options = { script: findSimulateFixture('review-loop'), scenario: SCENARIOS.reviewFailThenPass, call: 2 };

    assert.deepEqual(await inspect(Object.create(options)), await inspect(options));
  });
});
