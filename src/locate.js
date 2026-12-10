import { stat } from 'node:fs/promises';
import { dirname, parse, resolve } from 'node:path';
import { findBanner } from './banner.js';
import { buildMappedScript } from './build.js';
import { formatBuildCommand, formatCommandPath } from './build-command.js';
import { checkContract } from './check-contract.js';
import { convertRuntimePosition } from './convert-runtime-position.js';
import { formatDisplayPath } from './display-path.js';
import { findConfigWorkflows } from './find-config-workflows.js';
import { isBuiltScript } from './is-built-script.js';
import { isObject } from './is-object.js';
import { CONFIG_FILES_TEXT, loadCommandConfig } from './load-config.js';
import { MISSING_FILE_CODES } from './missing-file-codes.js';
import { formatOversizeReason } from './read-byte-limit.js';
import { readScript } from './read-script.js';
import { findRealPath, formatRealDisplayPath, formatSpelledDisplayPath } from './real-path.js';
import { countLines } from './source-position.js';
import { UsageError } from './usage-error.js';

/** @typedef {import('./finding.js').Finding} Finding */

/**
 * @typedef {object} ScriptWorkflow The workflow a built script comes from.
 * @property {string} entry
 * @property {boolean} banner Whether the build that rewrites the script writes the banner.
 */

// A misspelled key such as `Entry` would otherwise be dropped, and the entry found another way.
const LOCATE_OPTION_KEYS = new Set(['script', 'line', 'column', 'runtime', 'entry', 'config']);

/**
 * @typedef {object} LocateOptions
 * @property {string} script The built script, relative to the working directory or absolute.
 * @property {number} line The script's 1-based line, or with `runtime` the runtime's.
 * @property {number} [column] The 1-based column on that line. Defaults to 1.
 * @property {boolean} [runtime] Reads `line` and `column` as the runtime numbers them in a stack trace.
 *   Defaults to false.
 * @property {string} [entry] The entry the script is built from. Wins over the banner and the config file.
 * @property {string} [config] The config file whose workflow with this `out` names the entry of a script with
 *   no banner. Defaults to the one of dwfb.config.js and dwfb.config.mjs that exists in the working directory.
 */

/**
 * @typedef {object} LocateResult
 * @property {boolean} ok False when a source has a finding or the script differs from the script the build
 *   gives. Every field but `findings` is then null or false.
 * @property {string | null} file The source file. For a line the build adds, the source whose constant, scope
 *   or imported names the line holds, or null for a line of no source, such as the banner.
 * @property {number | null} line The source's 1-based line, or null for a line the build adds.
 * @property {number | null} column The source's 1-based column, or null for a line the build adds.
 * @property {string | null} text The source line, or null for a line the build adds.
 * @property {boolean} generated True for a line the build adds.
 * @property {Finding[]} findings
 * Every path is relative to the real path of the working directory, with forward slashes, as a build gives it.
 */

/**
 * Maps a line of a built script to its source file, line and column. Builds the script in memory from its
 * entry, and writes and prints nothing.
 * Rejects with a UsageError for options of another shape, a script that does not exist, is not a file or is
 * larger than READ_BYTE_LIMIT, a line or column that is not a whole number of 1 or more or
 * lies past the script's text, with `runtime` a line that the runtime's numbering cannot convert, an entry it
 * cannot find, a banner that names a folder, a link that loops or the script itself as the entry, two config
 * files in the working directory when it needs one, and every usage error of the build.
 * @param {LocateOptions} options
 * @returns {Promise<LocateResult>}
 */
export async function locate(options = /** @type {LocateOptions} */ ({})) {
  if (!isObject(options)) throw new UsageError('locate() takes an options object');
  const unknownKey = Object.keys(options).find((key) => !LOCATE_OPTION_KEYS.has(key));
  if (unknownKey !== undefined) throw new UsageError(`locate() takes no option ${unknownKey}`);
  const { script, line, column = 1, runtime = false, entry, config } = options;
  if (typeof script !== 'string' || script === '') throw new UsageError('locate() needs script, the path of a built script');
  if (typeof line !== 'number') throw new UsageError('locate() needs line as a number');
  if (typeof column !== 'number') throw new UsageError('locate() takes column as a number');
  if (!isCount(line)) throw new UsageError(`The line ${line} is not a whole number of 1 or more`);
  if (!isCount(column)) throw new UsageError(`The column ${column} is not a whole number of 1 or more`);
  if (typeof runtime !== 'boolean') throw new UsageError('locate() takes runtime as a boolean');
  if (entry !== undefined && (typeof entry !== 'string' || entry === '')) throw new UsageError('locate() takes entry as the path of an entry file');
  if (config !== undefined && (typeof config !== 'string' || config === '')) throw new UsageError('locate() takes config as the path of a config file');

  const { size, bytes } = await readScript(script);
  if (bytes === null) throw new UsageError(`The script ${script} is ${formatOversizeReason(size)}`);
  const scriptText = bytes.toString('utf8');
  const banner = findBanner(scriptText);
  const scriptWorkflow = entry === undefined ? await findScriptWorkflow(script, banner, config) : { entry, banner: banner.hasSyntaxError || banner.path !== null };
  // A script that does not parse differs from every build, so the in-memory build takes its workflow's banner.
  const hasBanner = banner.hasSyntaxError ? scriptWorkflow.banner : banner.path !== null;
  // A script that breaks the contract is the script a user locates a runtime error in, so no rule fails this build.
  const { result, findSourcePosition, metaEnd } = await buildMappedScript({ entry: scriptWorkflow.entry, out: script, banner: hasBanner, check: true, validate: false });
  if (result.status === 'failed') return createFailedResult(result.findings);
  if (result.status === 'missing') throw new UsageError(`The script file ${script} does not exist`);
  if (result.status === 'stale') {
    // A script with no banner may come from a workflow whose build writes one, and the banner's bytes may make that script too large.
    const commandScript = hasBanner === scriptWorkflow.banner ? result.script : await buildCommandScript(script, scriptWorkflow);
    return createFailedResult([await createStaleFinding(script, scriptText, result.firstDifference.line, scriptWorkflow, commandScript)]);
  }
  const position = runtime ? convertRuntimePosition(scriptText, /** @type {number} */ (metaEnd), line, column) : { line, column };
  checkScriptPosition(scriptText, script, position, runtime ? { line, column } : null);
  const source = /** @type {NonNullable<typeof findSourcePosition>} */ (findSourcePosition)(position.line, position.column);

  return { ok: true, ...source, generated: source.line === null, findings: [] };
}

/**
 * @param {number} value
 * @returns {boolean} True for a whole number of 1 or more.
 */
function isCount(value) {
  return Number.isSafeInteger(value) && value >= 1;
}

/**
 * @param {string} script
 * @param {{ path: string | null, hasSyntaxError: boolean }} banner The script's banner, as findBanner gives it.
 * @param {string | undefined} config
 * @returns {Promise<ScriptWorkflow>} The entry of the config file's workflow, as formatDisplayPath gives it, with
 *   that workflow's banner, or the entry the banner names, as formatSpelledDisplayPath gives it, with true.
 */
async function findScriptWorkflow(script, banner, config) {
  const noBannerReason = banner.hasSyntaxError ? 'does not parse' : 'has no banner';
  let bannerEntryStats = null;
  let commandConfig = null;

  if (banner.path !== null) {
    // The build gives the banner path relative to the real path of the script's folder, so a path with a root
    // of this platform names no entry of a build. On POSIX a folder may be named C:x, so C:x/entry.js is relative.
    if (parse(banner.path).root !== '') {
      throw new UsageError(`The banner of the script ${script} names no relative path, so name the entry it is built from with --entry <file>`);
    }
    const bannerEntry = resolve(await findRealPath(dirname(resolve(script))), banner.path);
    // bannerEntry holds the real path of the script's folder, which a working directory spelled through a link or
    // by a Windows short name does not share, so a text comparison with that spelling would climb out of it.
    const displayBannerEntry = await formatSpelledDisplayPath(bannerEntry);
    try {
      bannerEntryStats = await stat(bannerEntry);
    } catch (error) {
      if (error.code === 'ELOOP') {
        throw new UsageError(`The banner of the script ${script} names the entry ${displayBannerEntry}, which is a link that loops, so name the entry it is built from with --entry <file>`);
      }
      if (!MISSING_FILE_CODES.has(error.code)) throw error;
    }
    if (bannerEntryStats === null) {
      throw new UsageError(`The banner of the script ${script} names the entry ${displayBannerEntry}, which does not exist, so name the entry it is built from with --entry <file>`);
    }
    if (!bannerEntryStats.isFile()) {
      throw new UsageError(`The banner of the script ${script} names the entry ${displayBannerEntry}, which is not a file, so name the entry it is built from with --entry <file>`);
    }
    if ((await findRealPath(bannerEntry)) === (await findRealPath(resolve(script)))) {
      throw new UsageError(`The banner of the script ${script} names the script itself as its entry, so name the entry it is built from with --entry <file>`);
    }
    return { entry: displayBannerEntry, banner: true };
  }
  // A script whose banner names its entry needs no config file, so two config files do not stop it.
  commandConfig = await loadCommandConfig(config);
  if (commandConfig === null) {
    throw new UsageError(`The script ${script} ${noBannerReason}, and no config file ${CONFIG_FILES_TEXT} exists here, so name the entry it is built from with --entry <file>`);
  }
  const [scriptWorkflow] = await findConfigWorkflows(commandConfig.config.workflows, 'out', script);
  if (scriptWorkflow !== undefined) return { entry: formatDisplayPath(scriptWorkflow.entry), banner: scriptWorkflow.banner };

  throw new UsageError(`The script ${script} ${noBannerReason}, and the config file ${commandConfig.file} has no workflow whose out is the script, so name the entry it is built from with --entry <file>`);
}

/**
 * @param {string} scriptText
 * @param {string} script
 * @param {{ line: number, column: number }} position
 * @param {{ line: number, column: number } | null} runtimePosition The line and column the caller gave with
 *   `runtime`, which the messages name.
 */
function checkScriptPosition(scriptText, script, { line, column }, runtimePosition) {
  const lines = scriptText.split('\n');
  const lastLine = countLines(scriptText);
  const lineLabel = runtimePosition === null ? `line ${line}` : `the runtime line ${runtimePosition.line}, which is line ${line},`;
  const columnLabel = runtimePosition === null ? `Column ${column}` : `The runtime column ${runtimePosition.column}, which is column ${column},`;

  if (line > lastLine) throw new UsageError(`The script ${script} ends on line ${lastLine}, so ${lineLabel} is past its end`);
  const lineLength = lines[line - 1].length;
  if (column > lineLength + 1) throw new UsageError(`${columnLabel} is past the end of ${lineLabel} of the script ${script}, which ends at column ${lineLength + 1}`);
}

/**
 * @param {Finding[]} findings
 * @returns {LocateResult}
 */
function createFailedResult(findings) {
  return { ok: false, file: null, line: null, column: null, text: null, generated: false, findings };
}

/**
 * @param {string} script
 * @param {string} scriptText The script's text on disk, which the command replaces.
 * @param {number} line The script's first line that differs from the script the build gives.
 * @param {ScriptWorkflow} scriptWorkflow
 * @param {string | null} commandScript The script the command builds, or null when that build has a finding.
 * @returns {Promise<Finding>} The finding, whose fix names the command that rewrites the script as its
 *   workflow gives it, after a step that removes the script when that command would refuse to replace it.
 */
async function createStaleFinding(script, scriptText, line, scriptWorkflow, commandScript) {
  // The command reads no config file, so it runs the contract check whatever the workflow's validate says.
  const breaksContract = commandScript !== null && checkContract(commandScript, '').length > 0;
  const buildCommand = formatBuildCommand(scriptWorkflow.entry, { out: script, 'no-banner': !scriptWorkflow.banner, 'no-validate': breaksContract });
  // A command whose build has a finding stops before its refusal, so the script stays in place until the source is fixed.
  const isRefused = commandScript !== null && !isBuiltScript(scriptText, scriptWorkflow.banner);
  const runStep = isRefused ? `Remove ${formatCommandPath(script)}, then run` : 'Run';
  // The script takes the form `dwfb build` gives its out, so both commands name one script one way.
  const scriptPath = await formatRealDisplayPath(script);

  return {
    rule: 'script-stale',
    message: 'The script differs from the script the build gives',
    fix: `${runStep} ${buildCommand}, since the line numbers may not match the source`,
    file: scriptPath,
    line,
    column: 1,
  };
}

/**
 * @param {string} script
 * @param {ScriptWorkflow} scriptWorkflow
 * @returns {Promise<string | null>} The script the command that rewrites the script builds, or null when
 *   that build has a finding.
 */
async function buildCommandScript(script, scriptWorkflow) {
  // createStaleFinding checks the script itself, and a validating build gives no script that breaks the contract.
  const { result } = await buildMappedScript({ entry: scriptWorkflow.entry, out: script, banner: scriptWorkflow.banner, write: false, validate: false });
  return result.script;
}
