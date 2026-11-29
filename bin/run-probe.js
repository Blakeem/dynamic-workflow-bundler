import { parseArgs } from 'node:util';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { formatProbeText } from '../src/format-probe-text.js';
import { probe } from '../src/probe.js';
import { formatRealDisplayPath } from '../src/real-path.js';
import { EXIT_FINDINGS, EXIT_SUCCESS, printCommandFailure, printResult, printUsageError } from './print-result.js';

const PROBE_USAGE = `Usage: dwfb probe (--out <file> | --check <report>) [--json] [--help]

Checks that the installed Workflow runtime behaves as this tool simulates it, the runtime of Claude Code
${CONTRACT_RUNTIME_VERSION}, with one run of a workflow script that starts no agent on that runtime.

  1. dwfb probe --out .claude/workflows/dwfb-probe.js writes the probe script.
  2. Ask Claude Code to run that workflow script and to write the result of the run to a JSON file.
  3. dwfb probe --check <file> prints each fact of that result that differs from what this tool simulates.

On Claude Code ${CONTRACT_RUNTIME_VERSION} the probe script starts no agent and uses no tokens. A runtime that accepts
one of the schemas that the probe script tries starts one agent for each such schema, and the fact of that
schema differs from its expected text. The Workflow tool still counts one agent for each agent() call that
the runtime refuses. A difference means that the installed runtime behaves in another way than the version this
tool was measured on, so a simulation may differ from a real run in that fact.

The facts do not cover a script that the runtime refuses before it runs, what an agent returns for a schema,
a text that belongs to one launch or one session, such as the args, the budget total and the tokens a budget
has spent, or the Claude Code version, which a script cannot see.

Options:
  --out <file>       Write the probe script to this file. An existing file must be a probe script that
                     dwfb probe wrote.
  --check <report>   Read this JSON file, which holds the result of a run of the probe script, and print
                     each fact that differs.
  --json             Print the result as one JSON object.
  --help             Print this help.
`;

const PROBE_OPTIONS = Object.freeze({
  out: { type: 'string' },
  check: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean' },
});

/**
 * @param {string[]} args
 * @returns {Promise<number>}
 */
export async function runProbe(args) {
  let parsed = null;
  let displayPath = null;
  let result = null;

  try {
    parsed = parseArgs({ args, options: PROBE_OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    if (!String(error.code).startsWith('ERR_PARSE_ARGS')) throw error;
    return printUsageError('dwfb probe', `${error.message}\n\n${PROBE_USAGE}`);
  }

  const { values, positionals } = parsed;
  if (values.help) return printResult(PROBE_USAGE);
  if (positionals.length > 0) return printUsageError('dwfb probe', `The command takes no argument ${JSON.stringify(positionals[0])}, only --out <file> or --check <report>.\n\n${PROBE_USAGE}`);
  if (values.out !== undefined && values.check !== undefined) return printUsageError('dwfb probe', `Name --out <file> or --check <report>, not both.\n\n${PROBE_USAGE}`);
  if (values.out === undefined && values.check === undefined) {
    return printUsageError('dwfb probe', `Name --out <file> to write the probe script, or --check <report> to check a probe report.\n\n${PROBE_USAGE}`);
  }
  if (values.out === '') return printUsageError('dwfb probe', `Name the file of the probe script with --out <file>.\n\n${PROBE_USAGE}`);
  if (values.check === '') return printUsageError('dwfb probe', `Name the probe report with --check <report>.\n\n${PROBE_USAGE}`);

  try {
    // The path that `dwfb build` and `dwfb validate` print for a file. It is formatted before the write, so that
    // no failure follows a written script.
    displayPath = await formatRealDisplayPath(values.out ?? values.check);
    result = await probe(values.out !== undefined ? { out: values.out } : { report: values.check });
  } catch (error) {
    return printCommandFailure('dwfb probe', error);
  }

  result = 'out' in result ? { ...result, out: displayPath } : { ...result, report: displayPath };
  const exitCode = result.ok ? EXIT_SUCCESS : EXIT_FINDINGS;
  if (values.json) return printResult(`${JSON.stringify(result, null, 2)}\n`, exitCode);
  return printResult(formatProbeText(result), exitCode);
}
