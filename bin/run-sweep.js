import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { formatSweepJson } from '../src/format-sweep-json.js';
import { formatSweepText } from '../src/format-sweep-text.js';
import { CONFIG_FILES_TEXT } from '../src/load-config.js';
import { sweep } from '../src/sweep.js';
import { runTargetCommand } from './run-target-command.js';

const SWEEP_USAGE = `Usage: dwfb sweep [<script>] [--scenarios <file>] [--config <path>] [--json] [--help]

Runs a workflow script against each scenario of a scenarios file with no model call, as the runtime of
Claude Code ${CONTRACT_RUNTIME_VERSION} runs it, then runs one scenario again per role with one call of the role dead, and
reports each role whose death the script does not show as the directives of the role say. With no script,
sweeps the out of each workflow of the config file that has scenarios. With a script and no --scenarios,
reads the scenarios file of the workflow of the config file whose out is the script.

A dead call gets null in place of its scripted return, which is what agent() returns for an agent that ended
with no output. The scenario's own simulation is the one with no dead call, and the sweep simulation is the
one with the dead call.

// @dead-agent-end <text> says that when an agent of the role dies, the end text of the sweep simulation holds
the text. // @dead-agent-log <text> says that the sweep simulation then logs a new line that holds the text.
The text is what follows the directive word, with the white space at both ends removed. Such a comment stands
alone on its line, and it marks each label property that gives a role and whose key starts on the first
line below it that is no line of another such comment alone, with no blank line between. A role whose
label a // @unreached comment marks is not swept.

The dead call of a role is the first call, in the order of the scenarios file and then in call order, whose
label gives the role, whose scripted return is no null, and whose scenario's own simulation ends with an end
text that holds none of the role's // @dead-agent-end texts. The end text of a simulation is the status of
the object it returns, '' for none, or <name>: <message> of the error it throws. An end text or a log line
holds a text when the text is a substring of it, compared as written. A new log line is a log line of the
sweep simulation that is left when each log line of the scenario's own simulation removes one equal line.

Options:
  --scenarios <file>   Read the scenarios of the script from this file.
  --config <path>      Read this config file in place of ${CONFIG_FILES_TEXT}.
  --json               Print the result as one JSON object.
  --help               Print this help.
`;

/**
 * @param {string[]} args
 * @returns {Promise<number>}
 */
export async function runSweep(args) {
  return runTargetCommand(args, { command: 'dwfb sweep', verb: 'sweeps', usage: SWEEP_USAGE, readResult: sweep, formatJson: formatSweepJson, formatText: formatSweepText });
}
