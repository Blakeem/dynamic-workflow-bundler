import { open, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { checkContract, formatScriptOversizeReason, SCRIPT_BYTE_LIMIT, SCRIPT_PARSER_DEPTH_MESSAGE } from './check-contract.js';
import { checkExistingScript } from './check-existing-script.js';
import { checkOutPath } from './check-out-path.js';
import { compileScript } from './compile-script.js';
import { formatForwardSlashes, isFolderPath } from './display-path.js';
import { findLineOrigin } from './expand-parts.js';
import { findDifferentLine } from './find-different-line.js';
import { createFinding } from './finding.js';
import { isObject } from './is-object.js';
import { isStackOverflowError } from './is-stack-overflow-error.js';
import { joinModules } from './join-modules.js';
import { linkModules } from './link-modules.js';
import { loadSources } from './load-sources.js';
import { MISSING_FILE_CODES } from './missing-file-codes.js';
import { READ_BYTE_LIMIT } from './read-byte-limit.js';
import { findRealPath } from './real-path.js';
import { UsageError } from './usage-error.js';
import { writeScript } from './write-script.js';

/** @typedef {import('./finding.js').Finding} Finding */
/** @typedef {import('./load-sources.js').LoadedSource} LoadedSource */
/** @typedef {import('./join-modules.js').SourcePosition} SourcePosition */

// A misspelled key such as `Write` would otherwise be dropped, and the build would write `out`.
const BUILD_OPTION_KEYS = new Set(['entry', 'out', 'banner', 'write', 'check', 'validate']);

/** The message of the source-too-deep finding for a built script that V8's compile overflows on. */
const SCRIPT_COMPILE_DEPTH_MESSAGE = 'The built script nests code deeper than the build can read';

/**
 * @typedef {object} BuildOptions
 * @property {string} entry The entry file, relative to the working directory or absolute.
 * @property {string} out The built script's path. Required even with `write: false`, since the banner names
 *   the entry relative to it.
 * @property {boolean} [banner] Writes the banner line. Defaults to true.
 * @property {boolean} [write] Writes the built script. Defaults to true, and to false with `check`.
 * @property {boolean} [check] Writes nothing, and compares the built script with the file at `out`.
 *   Defaults to false.
 * @property {boolean} [validate] Checks the built script against the contract before any write or
 *   comparison, and fails the build with each finding at the source line it comes from. Defaults to true.
 */

/**
 * @typedef {object} FirstDifference
 * @property {number} line The 1-based line of the built script where the file at `out` first differs.
 * @property {string | null} file The source that the line comes from, as LineOrigin gives it.
 * @property {number | null} sourceLine The source's line, or null for a line the build adds.
 */

/**
 * @typedef {object} BuildResult
 * @property {boolean} ok True when the build found nothing and, with check, the file at out is the built script.
 * @property {'written' | 'built' | 'fresh' | 'stale' | 'missing' | 'failed'} status `failed` when the build
 *   has a finding. Otherwise `written`, `built` with `write: false`, or with `check` one of `fresh` (the file
 *   at `out` is the built script), `stale` (it differs) or `missing` (no file is there).
 * @property {string | null} script The built script, or null when the build has a finding.
 * @property {string[]} sources Every source file read, once each: the entry, its parts in directive order,
 *   then each module, text file and JSON file in the order its first import reached it.
 * @property {Finding[]} findings
 * @property {FirstDifference} [firstDifference] Present when `status` is `stale`.
 * Every path is relative to the real path of the working directory, with forward slashes. A file on another
 * drive than the working directory gets its absolute real path, since no relative path reaches that drive.
 */

/**
 * @typedef {object} MappedBuild
 * @property {BuildResult} result
 * @property {((line: number, column: number) => import('./join-modules.js').SourcePosition) | null} findSourcePosition
 *   As JoinedScript gives it, with each path as BuildResult gives it. Null when the build has a finding.
 * @property {number | null} metaEnd The offset just after the built script's meta statement, or null when
 *   the build has a finding.
 */

/**
 * Builds one workflow script from an entry, its parts, and the modules, text files and JSON files it
 * imports. Prints nothing.
 * Rejects with a UsageError for options that are not an object, an unknown or wrong option, `check` with
 * `write: true`, a missing entry, an entry or `out` that ends in a path separator or a `.` or `..` segment, an
 * `out` that names a source, a folder or a path inside a file, an `out` on another drive than the entry
 * when the banner is on, and, with `write`, an existing file at `out` that is no built script.
 * @param {BuildOptions} options
 * @returns {Promise<BuildResult>}
 */
export async function build(options) {
  return (await buildMappedScript(options)).result;
}

/**
 * Builds as build() does, and also gives what maps each line of the built script to its source.
 * @param {BuildOptions} options
 * @returns {Promise<MappedBuild>}
 */
export async function buildMappedScript(options = /** @type {BuildOptions} */ ({})) {
  if (!isObject(options)) throw new UsageError('build() takes an options object');
  const unknownKey = Object.keys(options).find((key) => !BUILD_OPTION_KEYS.has(key));
  if (unknownKey !== undefined) throw new UsageError(`build() takes no option ${unknownKey}`);
  const { entry, out, banner = true, check = false, validate = true } = options;
  const { write = !check } = options;
  if (typeof entry !== 'string' || entry === '') throw new UsageError('build() needs entry, the path of an entry file');
  if (typeof out !== 'string' || out === '') throw new UsageError('build() needs out, the path of the built script');
  if (typeof banner !== 'boolean') throw new UsageError('build() takes banner as a boolean');
  if (typeof write !== 'boolean') throw new UsageError('build() takes write as a boolean');
  if (typeof check !== 'boolean') throw new UsageError('build() takes check as a boolean');
  if (typeof validate !== 'boolean') throw new UsageError('build() takes validate as a boolean');
  if (check && write) throw new UsageError('build() writes nothing with check, so it takes no write: true');
  if (isFolderPath(out)) throw new UsageError(`The out path ${out} names a folder. Name the built script's file in it`);

  const entryFile = await findEntryFile(entry);
  const outFile = resolve(out);
  // Source files are real paths, so each path they are reported against is a real path too.
  const workFolder = await realpath(process.cwd());
  const formatSourcePath = (file) => formatForwardSlashes(relative(workFolder, file));
  const { sources, parts, findings: loadFindings } = await loadSources(resolve(entry), banner);
  const [, ...importedFiles] = sources.keys();
  const sourceFiles = [...new Set([entryFile, ...parts, ...importedFiles])];
  await checkOutFile(outFile, out, sourceFiles);
  if (write) await checkExistingScript(outFile, out, banner);
  const bannerPath = banner ? formatForwardSlashes(relative(await findRealPath(dirname(outFile)), entryFile)) : null;
  if (bannerPath !== null && isAbsolute(bannerPath)) {
    throw new UsageError(`The out file ${out} is on another drive than the entry, so the banner cannot name the entry by a relative path`);
  }
  const sourcePaths = sourceFiles.map(formatSourcePath);
  const formatFindingPath = (finding) => ({ ...finding, file: formatSourcePath(finding.file) });
  // loadSources parses no entry larger than READ_BYTE_LIMIT, alone or with its parts, so such an entry has no source to link.
  if (!sources.has(entryFile)) return createFailedBuild(sourcePaths, loadFindings.map(formatFindingPath));
  const { order, findings: linkFindings } = linkModules(sources, entryFile, formatSourcePath);

  const entrySource = /** @type {LoadedSource} */ (sources.get(entryFile));
  const placedFindings = [...loadFindings, ...linkFindings].map((finding) => placeEntryFinding(finding, entrySource));
  const findings = sortFindings(placedFindings, sourceFiles).map(formatFindingPath);
  if (findings.length > 0) return createFailedBuild(sourcePaths, findings);

  const entryFolder = dirname(entryFile);
  const joinedSources = order.map((file) => ({ ...sources.get(file), path: formatForwardSlashes(relative(entryFolder, file)) }));
  const joined = joinModules({ entry: entrySource, sources: joinedSources, bannerPath });
  const { script, lineOrigins } = joined;
  const scriptByteCount = Buffer.byteLength(script, 'utf8');
  // compileBuiltScript and the contract check parse the built script, and a parse past READ_BYTE_LIMIT may exhaust Node's heap.
  if (scriptByteCount > READ_BYTE_LIMIT) return createFailedBuild(sourcePaths, [formatFindingPath(createScriptSizeFinding(scriptByteCount, entryFile))]);
  // The entry's edits all follow its meta statement, so the offset holds in the built script.
  const metaEnd = entrySource.analysis.metaEnd;
  const findSourcePosition = (line, column) => {
    const position = joined.findSourcePosition(line, column);
    return { ...position, file: position.file === null ? null : formatSourcePath(position.file) };
  };

  const compileFinding = compileBuiltScript(script, metaEnd, entryFile);
  if (compileFinding !== null) return createFailedBuild(sourcePaths, [formatFindingPath(compileFinding)]);
  // sortFindings orders by real path, so the contract findings take joinModules' real-path mapper.
  const contractFindings = validate ? checkBuiltScript(script, scriptByteCount, entryFile, joined.findSourcePosition) : [];
  if (contractFindings.length > 0) return createFailedBuild(sourcePaths, sortFindings(contractFindings, sourceFiles).map(formatFindingPath));
  if (check) {
    const comparison = await compareOutFile(outFile, script, lineOrigins, formatSourcePath);
    return { result: { ok: comparison.status === 'fresh', ...comparison, script, sources: sourcePaths, findings: [] }, findSourcePosition, metaEnd };
  }
  if (write) await writeScript(outFile, script);

  return { result: { ok: true, status: write ? 'written' : 'built', script, sources: sourcePaths, findings: [] }, findSourcePosition, metaEnd };
}

/**
 * @param {string[]} sourcePaths
 * @param {Finding[]} findings Each with its path as BuildResult gives it.
 * @returns {MappedBuild}
 */
function createFailedBuild(sourcePaths, findings) {
  return { result: { ok: false, status: 'failed', script: null, sources: sourcePaths, findings }, findSourcePosition: null, metaEnd: null };
}

/**
 * @param {string} outFile
 * @param {string} script
 * @param {import('./join-modules.js').LineOrigin[]} lineOrigins
 * @param {(file: string) => string} formatSourcePath
 * @returns {Promise<{ status: 'fresh' | 'stale' | 'missing', firstDifference?: FirstDifference }>}
 */
async function compareOutFile(outFile, script, lineOrigins, formatSourcePath) {
  const builtBytes = Buffer.from(script, 'utf8');
  let diskBytes = null;

  try {
    // A file longer than the built script differs from it within one byte past its end, so no more is read.
    diskBytes = await readFileStart(outFile, builtBytes.length + 1);
  } catch (error) {
    if (MISSING_FILE_CODES.has(error.code)) return { status: 'missing' };
    throw error;
  }
  const line = findDifferentLine(builtBytes, diskBytes);
  if (line === null) return { status: 'fresh' };
  const origin = lineOrigins[line - 1];

  return {
    status: 'stale',
    firstDifference: { line, file: origin.file === null ? null : formatSourcePath(origin.file), sourceLine: origin.line },
  };
}

/**
 * @param {string} file
 * @param {number} byteCount
 * @returns {Promise<Buffer>} The file's first byteCount bytes, or all of a shorter file.
 */
async function readFileStart(file, byteCount) {
  const handle = await open(file, 'r');
  const buffer = Buffer.alloc(byteCount);
  let totalCount = 0;
  let readCount = -1;

  try {
    // A read may give fewer bytes than it was asked for before the file ends.
    while (totalCount < byteCount && readCount !== 0) {
      ({ bytesRead: readCount } = await handle.read(buffer, totalCount, byteCount - totalCount, totalCount));
      totalCount += readCount;
    }
  } finally {
    await handle.close();
  }

  return buffer.subarray(0, totalCount);
}

/**
 * Every source of the script passed its checks, so a built script that does not compile is a defect of
 * this tool, not of a source. V8's compile can still run out of stack on code that acorn reads, and it
 * gives no place, so its source-too-deep finding names the entry.
 * @param {string} script
 * @param {number} metaEnd The offset just after the meta statement.
 * @param {string} entryFile The entry's real path.
 * @param {(script: string, metaEnd: number) => void} [compile] Replaced only by a test, since the depth that
 *   overflows V8's compile and not acorn's parse shifts from run to run.
 * @returns {Finding | null} The source-too-deep finding at line 1, column 1 of the entry, or null when the
 *   script compiles.
 */
export function compileBuiltScript(script, metaEnd, entryFile, compile = compileScript) {
  try {
    compile(script, metaEnd);
  } catch (error) {
    if (isStackOverflowError(error)) return createFinding('source-too-deep', SCRIPT_COMPILE_DEPTH_MESSAGE, entryFile, '', 0);
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error(`The built script does not compile, which is a defect in dynamic-workflow-bundler. ${error.message}`, { cause: error });
  }

  return null;
}

/**
 * Checks a built script against the contract. The size finding names the entry, since no source
 * line makes a script too large, and checkContract's own size finding would repeat it.
 * @param {string} script A built script of at most READ_BYTE_LIMIT bytes.
 * @param {number} scriptByteCount
 * @param {string} entryFile The entry's real path.
 * @param {(line: number, column: number) => SourcePosition} findSourcePosition As JoinedScript gives it.
 * @returns {Finding[]} Each with the real path of its source, unsorted.
 */
function checkBuiltScript(script, scriptByteCount, entryFile, findSourcePosition) {
  const sizeFindings = scriptByteCount > SCRIPT_BYTE_LIMIT ? [createScriptSizeFinding(scriptByteCount, entryFile)] : [];
  const ruleFindings = checkContract(script, '', scriptByteCount, true).filter((finding) => finding.rule !== 'script-too-large');
  const placedFindings = ruleFindings.map((finding) => placeContractFinding(finding, findSourcePosition(finding.line, finding.column)));

  return [...sizeFindings, ...placedFindings];
}

/**
 * Every source of the script passed its checks, so a contract finding on a line the build adds is a defect
 * of this tool, not of a source.
 * @param {Finding} finding A finding of checkContract on the built script.
 * @param {SourcePosition} position The source position of the finding's line and column.
 * @returns {Finding} The finding at its source file, line and column. A source-too-deep finding from the parser
 *   names line 1, column 1 of its source file, since the depth where the parser's stack ends differs between runs.
 */
export function placeContractFinding(finding, position) {
  if (position.line === null || position.column === null || position.file === null) {
    throw new Error(
      `The built script breaks the rule ${finding.rule} at line ${finding.line}, column ${finding.column}, on a line the build adds, which is a defect in dynamic-workflow-bundler. Build with --no-validate, or validate: false, until it is fixed`,
    );
  }
  if (finding.message === SCRIPT_PARSER_DEPTH_MESSAGE) return { ...finding, file: position.file, line: 1, column: 1 };
  return { ...finding, file: position.file, line: position.line, column: position.column };
}

/**
 * @param {number} scriptByteCount The size of a built script larger than SCRIPT_BYTE_LIMIT.
 * @param {string} entryFile
 * @returns {Finding} The script-too-large finding at line 1, column 1 of the entry.
 */
function createScriptSizeFinding(scriptByteCount, entryFile) {
  return createFinding('script-too-large', `The built script is ${formatScriptOversizeReason(scriptByteCount)}`, entryFile, '', 0);
}

/**
 * @param {string} entry
 * @returns {Promise<string>} The entry's real path.
 */
async function findEntryFile(entry) {
  let entryFile = '';

  try {
    entryFile = await realpath(resolve(entry));
  } catch (error) {
    if (MISSING_FILE_CODES.has(error.code)) throw new UsageError(`The entry file ${entry} does not exist`);
    throw error;
  }
  if (isFolderPath(entry) || !(await stat(entryFile)).isFile()) throw new UsageError(`The entry ${entry} is not a file`);

  return entryFile;
}

/**
 * @param {string} outFile
 * @param {string} out The path as the caller gave it.
 * @param {string[]} sourceFiles The real path of every source.
 */
async function checkOutFile(outFile, out, sourceFiles) {
  let outRealFile = null;

  try {
    outRealFile = await realpath(outFile);
  } catch (error) {
    if (!MISSING_FILE_CODES.has(error.code)) throw error;
  }
  if (outRealFile !== null && sourceFiles.includes(outRealFile)) throw new UsageError(`The out file ${out} is a source of this build`);
  await checkOutPath(outFile, `The out path ${out}`);
}

/**
 * A finding on the entry is placed in the entry's text with each part in place of its directive, so a
 * finding on a part's line names the part and its own line.
 * @param {Finding} finding
 * @param {LoadedSource} entrySource
 * @returns {Finding}
 */
function placeEntryFinding(finding, entrySource) {
  if (finding.file !== entrySource.file) return finding;
  const origin = findLineOrigin(entrySource.includes, finding.line);
  return { ...finding, file: origin.file ?? entrySource.file, line: origin.line };
}

/**
 * @param {Finding[]} findings
 * @param {string[]} sourceFiles In read order.
 * @returns {Finding[]} Ordered by source file, then line, then column.
 */
function sortFindings(findings, sourceFiles) {
  const findSourceIndex = (file) => sourceFiles.indexOf(file);
  return [...findings].sort(
    (first, second) => findSourceIndex(first.file) - findSourceIndex(second.file) || first.line - second.line || first.column - second.column,
  );
}
