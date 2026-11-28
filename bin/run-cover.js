import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { cover } from '../src/cover.js';
import { formatCoverJson } from '../src/format-cover-json.js';
import { formatCoverText } from '../src/format-cover-text.js';
import { CONFIG_FILES_TEXT } from '../src/load-config.js';
import { runTargetCommand } from './run-target-command.js';

const COVER_USAGE = `Usage: dwfb cover [<script>] [--scenarios <file>] [--config <path>] [--json] [--help]

Runs a workflow script against each scenario of a scenarios file with no model call, as the runtime of
Claude Code ${CONTRACT_RUNTIME_VERSION} runs it, and reports each role, throw site, end state and phase of the
script that no scenario reaches, and each phase that a scenario uses and meta.phases does not list. With no
script, covers the out of each workflow of the config file that has scenarios. With a script and no
--scenarios, reads the scenarios file of the workflow of the config file whose out is the script.

A scenario reaches a role when its simulation makes a call of the role: the longest role of the script that
the call's label starts with. It reaches a throw site when its simulation ends with an error whose newest
frame is the new keyword of the site's throw new <Name>(...) statement. An error that the script catches
reaches no throw site. A thrown value with no stack, such as a value that is no Error, reaches no throw
site. A scenario reaches an end state when its simulation returns an object whose status is the end state,
or, with no status that is a string of 1 or more characters, when its endState is the end state, with each
run of ASCII digits read as N on both sides. It reaches a phase of meta.phases when a call of its
simulation runs under that phase.

// @end-states alone on the line above a const declaration of one name, with no destructuring, declares the
end states it lists. Its value is an object literal or an array literal, which may sit inside
Object.freeze(...), and each of its values is a string of 1 or more characters, written as a string literal
or a template literal with no \${...}. A script with no such comment declares no end state.
// @unreached <reason> alone on the line above a throw site or a label marks the throw site or the role of
the label as one that no scenario can reach, so it gets no finding while no scenario reaches it. A comment
above a line that holds a throw site marks the throw site alone.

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
export async function runCover(args) {
  return runTargetCommand(args, { command: 'dwfb cover', verb: 'covers', usage: COVER_USAGE, readResult: cover, formatJson: formatCoverJson, formatText: formatCoverText });
}
