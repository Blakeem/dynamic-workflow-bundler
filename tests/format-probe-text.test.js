import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatProbeText } from '../src/format-probe-text.js';

const CHECK = { ok: true, runtime: '2.1.332', report: 'probe-report.json', factCount: 122, differences: [] };

describe('formatProbeText', () => {
  it('prints one line for a written probe script', () => {
    assert.equal(
      formatProbeText({ ok: true, runtime: '2.1.332', out: '.claude/workflows/dwfb-probe.js', factCount: 122 }),
      'Wrote the probe script to .claude/workflows/dwfb-probe.js. Run it as a workflow in Claude Code, save the result as JSON, and pass that file to dwfb probe --check.\n',
    );
  });

  it('prints one line for a check with no difference', () => {
    assert.equal(formatProbeText(CHECK), 'probe-report.json: 122 facts, each as on Claude Code 2.1.332.\n');
  });

  it('prints three lines per changed, missing and added fact, then the count of facts that differ', () => {
    const differences = [
      { fact: 'names: setTimeout id', runtime: 'ok: object', expected: 'ok: number' },
      { fact: 'clock: Date.now', runtime: null, expected: 'threw Error: no clock' },
      { fact: 'values: new fact', runtime: 'ok: 1', expected: null },
    ];

    assert.equal(
      formatProbeText({ ...CHECK, ok: false, differences }),
      [
        '"names: setTimeout id"',
        '  runtime:  "ok: object"',
        '  expected: "ok: number"',
        '"clock: Date.now"',
        '  runtime:  not in the report',
        '  expected: "threw Error: no clock"',
        '"values: new fact"',
        '  runtime:  "ok: 1"',
        '  expected: not known to this version of dwfb',
        'probe-report.json: 2 of 122 facts differ from Claude Code 2.1.332, and the report holds 1 fact that this version of dwfb does not know.',
        '',
      ].join('\n'),
    );
  });

  it('counts no expected fact as differing for a report whose only differences are facts it alone holds', () => {
    const differences = [
      { fact: 'values: one', runtime: 'ok: 1', expected: null },
      { fact: 'values: two', runtime: 'ok: 2', expected: null },
    ];

    assert.equal(
      formatProbeText({ ...CHECK, ok: false, differences }).split('\n').at(-2),
      'probe-report.json: 0 of 122 facts differ from Claude Code 2.1.332, and the report holds 2 facts that this version of dwfb does not know.',
    );
  });

  it('writes each hidden character of a fact and its texts as its escape, so that each stays on its line', () => {
    const differences = [{ fact: 'a\nb', runtime: 'ok: x\u2028y', expected: 'ok: \u0000' }];

    assert.equal(
      formatProbeText({ ...CHECK, ok: false, differences }),
      '"a\\u{000A}b"\n  runtime:  "ok: x\\u{2028}y"\n  expected: "ok: \\u{0000}"\nprobe-report.json: 1 of 122 facts differ from Claude Code 2.1.332.\n',
    );
  });

  it('quotes each text, so that a difference in one trailing space and an empty runtime text show', () => {
    const differences = [
      { fact: 'boundary: pipeline null skips later stages', runtime: 'ok: string [null]', expected: 'ok: string [null] ' },
      { fact: 'values: log return', runtime: '', expected: 'ok: undefined' },
    ];

    assert.deepEqual(formatProbeText({ ...CHECK, ok: false, differences }).split('\n').slice(0, 6), [
      '"boundary: pipeline null skips later stages"',
      '  runtime:  "ok: string [null]"',
      '  expected: "ok: string [null] "',
      '"values: log return"',
      '  runtime:  ""',
      '  expected: "ok: undefined"',
    ]);
  });

  it('quotes each fact, so that a fact that differs from another in one trailing space and an empty fact show', () => {
    const differences = [
      { fact: 'names: setTimeout id', runtime: null, expected: 'ok: number' },
      { fact: 'names: setTimeout id ', runtime: 'ok: number', expected: null },
      { fact: '', runtime: 'ok: 1', expected: null },
    ];
    const lines = formatProbeText({ ...CHECK, ok: false, differences }).split('\n');

    assert.deepEqual([lines[0], lines[3], lines[6]], ['"names: setTimeout id"', '"names: setTimeout id "', '""']);
  });
});
