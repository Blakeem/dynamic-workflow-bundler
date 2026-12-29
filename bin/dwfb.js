#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { printResult, printUsageError } from './print-result.js';

const MAIN_USAGE = `Usage: dwfb <command> [options]

Commands:
  build [<entry>] [--out <file>]   Build workflow scripts from an entry, its parts, and the modules,
                                   text files and JSON files it imports.
  cover [<script>] [--scenarios <file>]
                                   Run a workflow script against each scenario of a scenarios file, with
                                   no model call, and report each role, throw site, end state and phase
                                   that no scenario reaches.
  inspect <script> [--scenarios <file>] [--scenario <name>] [--call <index>] [--child <index>]
                                   Run a workflow script against one scenario with no model call, and
                                   print the events of the simulation in order, or one call or child
                                   call in full.
  locate <script> <line>[:<column>]
                                   Print the source line that a line of a built script comes from.
  map [<script>] [--scenarios <file>] [--out <file>]
                                   Run a workflow script against each scenario of a scenarios file, with
                                   no model call, and write the flow map of every path they reach.
  probe (--out <file> | --check <report>)
                                   Write a workflow script that returns facts about the runtime, or report
                                   each fact of its result that differs from what this tool simulates.
  simulate [<script>] [--scenarios <file>]
                                   Run a workflow script against each scenario of a scenarios file, with
                                   no model call, and print how each simulation ended.
  snapshot [<script>] [--scenarios <file>] [--out <file>]
                                   Run a workflow script against each scenario of a scenarios file, with
                                   no model call, and write one copy of each distinct prompt per role.
  sweep [<script>] [--scenarios <file>]
                                   Run each scenario of a workflow script, then one scenario again per
                                   role with one call of the role dead, with no model call, and report
                                   each role whose death the script does not show.
  validate [<script>...]           Report each rule of the runtime and the API that a workflow script
                                   breaks.

Options:
  --help      Print this help.
  --version   Print the version.

Run dwfb <command> --help to see the options of a command.
`;

for (const stream of [process.stdout, process.stderr]) stream.on('error', ignoreClosedPipe);
process.exitCode = await runCommand(process.argv.slice(2));

/**
 * A reader such as `head` may close the pipe early, and the command must still finish its file writes and keep its
 * own exit code. Without a listener, Node ends the process with exit code 1 at the next write.
 * @param {NodeJS.ErrnoException} error
 */
function ignoreClosedPipe(error) {
  if (error.code !== 'EPIPE') throw error;
}

/**
 * Imports the module of a command only when the command runs, since the modules of all commands together cost
 * every call their load time.
 * @param {string[]} args
 * @returns {Promise<number>} The exit code.
 */
async function runCommand(args) {
  const [command, ...commandArgs] = args;

  const isMainOption = command === '--version' || command === '--help';

  if (command === 'build') return (await import('./run-build.js')).runBuild(commandArgs);
  if (command === 'cover') return (await import('./run-cover.js')).runCover(commandArgs);
  if (command === 'inspect') return (await import('./run-inspect.js')).runInspect(commandArgs);
  if (command === 'locate') return (await import('./run-locate.js')).runLocate(commandArgs);
  if (command === 'map') return (await import('./run-map.js')).runMap(commandArgs);
  if (command === 'probe') return (await import('./run-probe.js')).runProbe(commandArgs);
  if (command === 'simulate') return (await import('./run-simulate.js')).runSimulate(commandArgs);
  if (command === 'snapshot') return (await import('./run-snapshot.js')).runSnapshot(commandArgs);
  if (command === 'sweep') return (await import('./run-sweep.js')).runSweep(commandArgs);
  if (command === 'validate') return (await import('./run-validate.js')).runValidate(commandArgs);
  if (isMainOption && commandArgs.length > 0) return printUsageError('dwfb', `The option ${command} takes no other argument, and ${JSON.stringify(commandArgs[0])} follows it.\n\n${MAIN_USAGE}`);
  if (command === '--version') return printResult(`${readVersion()}\n`);
  if (command === '--help') return printResult(MAIN_USAGE);

  const problem = command === undefined ? 'No command was given' : `Unknown command or option ${command}`;
  return printUsageError('dwfb', `${problem}.\n\n${MAIN_USAGE}`);
}

/**
 * @returns {string}
 */
function readVersion() {
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
}
