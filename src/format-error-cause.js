import { existsSync, statSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, parse, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatForwardSlashes } from './display-path.js';
import { findRealPath, formatSpelledDisplayPath } from './real-path.js';

// Command output holds no absolute path. Node's load errors quote a module path, end the importing file's path
// after "imported from" at a semicolon or the line's end, and leave other paths bare. A bare path can hold a
// space, so the pattern matches it up to its first white space and findBarePathToken reads its end from the disk.
// On Windows a path may open with the \\?\ prefix, such as the package.json path of a module scope error, or
// with a UNC share, as \\server\share\ or \\?\UNC\server\share\ gives it, and a file URL may name a host.
// A message that the user's code throws may open a path with \\.\ or write a slash after the drive.
const FILE_URL_ROOT = String.raw`file:\/\/[^\/\s'"]*\/`;
const DISK_ROOT = String.raw`(?:\\\\[?.]\\)?[A-Za-z]:[\\/]|\\\\(?:\?\\UNC\\)?[^\\\s'"]+\\[^\\\s'"]+\\|\/`;
const ABSOLUTE_PATH_PATTERN = new RegExp([
  String.raw`(?<=(?<quote>['"]))(?:${FILE_URL_ROOT}|${DISK_ROOT})[^'"\n]+(?=\k<quote>)`,
  String.raw`(?<= imported from )(?:${FILE_URL_ROOT}|${DISK_ROOT})[^;\n]*`,
  String.raw`${FILE_URL_ROOT}[^\s'"]+`,
  String.raw`(?<bare>(?<![\w/\\.:])(?:${DISK_ROOT})[^\s'"]+)`,
].join('|'), 'g');
// Windows rules, for a path that the user's code wrote. Every platform reads the form, since a path of that platform
// can follow it in one token.
const SLASH_DRIVE_PATTERN = /^(?:\\\\[?.]\\)?[A-Za-z]:\//;
// Windows rules, for a path that the user's code wrote. No Windows file name holds a colon, so text that opens with a
// URL scheme or a drive continues no folder name.
const COLON_ROOT_PATTERN = /^(?:file:|\/[A-Za-z]:\/|(?:\\\\[?.]\\)?[A-Za-z]:)/;
const BARE_PATH_TEXT_PATTERN = /^[^'"\n]*/;
// A file name holds at most 255 characters on the supported platforms, and punctuation can follow it. With no limit,
// a long line of prose after a path costs one disk read per word.
const BARE_NAME_LENGTH_LIMIT = 300;
// The running platform's rules, for a path that Node or the user's code wrote: a backslash is a letter of a POSIX name.
const PATH_SEPARATOR_PATTERN = process.platform === 'win32' ? /[\\/]/g : /\//g;
const TRAILING_PUNCTUATION_PATTERN = /^(.*?)([.,;:)]*)$/s;
// Node quotes the pathname of a file URL for an invalid specifier, which on Windows puts a slash before the drive.
const URL_PATHNAME_DRIVE_PATTERN = /^\/[A-Za-z]:\//;
const WINDOWS_LONG_PATH_PREFIX = '\\\\?\\';
// A drive must follow, since a device path such as \\.\pipe\x with no prefix reads as a relative path.
const WINDOWS_DEVICE_DRIVE_PREFIX_PATTERN = /^\\\\\.\\(?=[A-Za-z]:)/;
const WINDOWS_UNC_PREFIX_PATTERN = /^\\\\[?.]\\UNC\\/;
const UNC_PREFIX = '\\\\';
const TEXTLESS_THROW_CAUSE = 'Its code threw a value that has no text';

/**
 * @param {unknown} error What the user's code threw or rejected with, such as the import of a config file.
 * @returns {Promise<string>} The error's message with no absolute path and no closing period, or a fixed cause
 *   for a value with no text.
 */
export async function formatErrorCause(error) {
  // A copy keeps its own lastIndex, so two calls at one time do not move each other's walk.
  const pathPattern = new RegExp(ABSOLUTE_PATH_PATTERN);
  let message = '';
  let periodlessMessage = '';
  let position = 0;
  let cause = '';

  try {
    message = String(error instanceof Error ? error.message : error);
  } catch {
    // String() throws for a value with no primitive form, such as Object.create(null).
    return TEXTLESS_THROW_CAUSE;
  }
  // The period goes before the paths are named, so a path named `.` at the message's end stays.
  periodlessMessage = message.replace(/\.$/, '');
  for (let match = pathPattern.exec(periodlessMessage); match !== null; match = pathPattern.exec(periodlessMessage)) {
    const matchToken = match.groups?.bare === undefined ? match[0] : findBarePathToken(periodlessMessage.slice(match.index), match[0]);
    const token = SLASH_DRIVE_PATTERN.test(matchToken) ? endTokenBeforeNextPath(periodlessMessage, match.index, matchToken) : matchToken;
    cause += `${periodlessMessage.slice(position, match.index)}${await formatPathToken(token)}`;
    position = match.index + token.length;
    pathPattern.lastIndex = position;
  }
  cause += periodlessMessage.slice(position);

  return cause.trim() === '' ? TEXTLESS_THROW_CAUSE : cause;
}

/**
 * Finds where an unquoted disk path ends, which the message does not mark.
 * @param {string} message The message from the start of the path on.
 * @param {string} token The start of the message up to its first white space or quote.
 * @returns {string} The start of the message that names the longest existing path in the deepest existing folder,
 *   with any punctuation that follows it. When that folder holds no such path, the start up to the first white
 *   space after the folder, and when that folder is the root the token.
 */
function findBarePathToken(message, token) {
  const [text] = /** @type {RegExpExecArray} */ (BARE_PATH_TEXT_PATTERN.exec(message));
  const file = readDiskPath(text);
  const { root } = parse(file);
  let folder = root;
  let nameText = '';
  let nameLength = -1;
  let ends = [];
  let end = undefined;

  // Windows reads prose after `//` as the name of a network share, which a disk read would look up.
  if (/\s/.test(root)) return token;

  // The folder comes before the name, since for a missing file in `my dir` the longest existing start can be a
  // sibling `my`.
  for (const { index } of file.slice(root.length).matchAll(PATH_SEPARATOR_PATTERN)) {
    const parentFolder = file.slice(0, root.length + index + 1);
    if (!isFolder(parentFolder)) break;
    folder = parentFolder;
  }

  nameText = file.slice(folder.length);
  // No existing path reaches past the next separator, since the folder is the deepest one.
  nameLength = Math.min(nameText.split(PATH_SEPARATOR_PATTERN, 1)[0].length, BARE_NAME_LENGTH_LIMIT);
  ends = Array.from(nameText.matchAll(/\s+|$/g), ({ index }) => index);
  end = ends.findLast((nameEnd) => nameEnd <= nameLength && existsSync(splitPunctuation(`${folder}${nameText.slice(0, nameEnd)}`).pathText));

  if (end === undefined && folder === root) return token;
  return text.slice(0, text.length - nameText.length + (end ?? ends[0]));
}

/**
 * Ends a token before a second path in it, such as in `'C:/a -> /b'`, so that the second path is named on its own.
 * @param {string} message
 * @param {number} start Where the token starts in the message.
 * @param {string} token
 * @returns {string} The token up to its second path, else the entire token. Text with no URL scheme and no drive that
 *   continues an existing folder, such as `/b` in `C:/Program Files (x86)/b`, is no second path.
 */
function endTokenBeforeNextPath(message, start, token) {
  const pathPattern = new RegExp(ABSOLUTE_PATH_PATTERN);
  const end = start + token.length;

  pathPattern.lastIndex = start + 1;
  for (let match = pathPattern.exec(message); match !== null && match.index < end; match = pathPattern.exec(message)) {
    const firstPathText = message.slice(start, match.index);
    if (COLON_ROOT_PATTERN.test(match[0]) || !isFolder(readDiskPath(firstPathText))) return firstPathText;
    pathPattern.lastIndex = match.index + 1;
  }

  return token;
}

/**
 * A token that is no path on disk stays as it is, since an error message the user's code throws, such as one
 * that quotes a regular expression, can hold text that looks like a path.
 * @param {string} token An absolute path or file URL, with any punctuation that follows it in the message.
 * @returns {Promise<string>} The real path relative to the real path of the working directory, since Node's
 *   message names real paths, else the path as formatSpelledDisplayPath gives it, with the punctuation kept.
 */
async function formatPathToken(token) {
  const { pathText, punctuation } = splitPunctuation(token);
  let file = pathText;
  let realFile = '';
  let realRelativePath = '';

  if (pathText.startsWith('file:')) {
    try {
      file = fileURLToPath(pathText);
    } catch {
      return token;
    }
  }
  file = readDiskPath(file);
  // The running platform's rules, for a path that the user's code wrote. On POSIX a drive is the start of a relative name.
  if (!isAbsolute(file) || !isPathOnDisk(file)) return token;
  try {
    // The last name resolves too, since a thrown message can name a link, such as the working directory's spelling.
    realFile = await findRealPath(file);
    realRelativePath = relative(await realpath(process.cwd()), realFile);
  } catch {
    // A realpath error, such as for a link that loops, would hide the failure, so the path keeps its spelling.
    return `${await formatSpelledDisplayPath(file)}${punctuation}`;
  }
  // On Windows relative() gives an absolute path for a real path on another drive than the real path of the
  // working directory, which has no relative form, so the path keeps its spelling.
  if (isAbsolute(realRelativePath)) return `${await formatSpelledDisplayPath(file)}${punctuation}`;

  return `${formatForwardSlashes(realRelativePath) || '.'}${punctuation}`;
}

/**
 * @param {string} token
 * @returns {{ pathText: string, punctuation: string }}
 */
function splitPunctuation(token) {
  const [, pathText, punctuation] = /** @type {RegExpExecArray} */ (TRAILING_PUNCTUATION_PATTERN.exec(token));
  return { pathText, punctuation };
}

/**
 * @param {string} pathText A path as a message names it, or text that starts with one.
 * @returns {string} The text with no Windows long path prefix and no \\.\ prefix of a drive or a UNC share, and with
 *   no slash before a drive on Windows. Only its start changes.
 */
function readDiskPath(pathText) {
  if (process.platform === 'win32' && URL_PATHNAME_DRIVE_PATTERN.test(pathText)) return pathText.slice(1);
  if (WINDOWS_UNC_PREFIX_PATTERN.test(pathText)) return pathText.replace(WINDOWS_UNC_PREFIX_PATTERN, UNC_PREFIX);
  if (pathText.startsWith(WINDOWS_LONG_PATH_PREFIX)) return pathText.slice(WINDOWS_LONG_PATH_PREFIX.length);
  return pathText.replace(WINDOWS_DEVICE_DRIVE_PREFIX_PATTERN, '');
}

/**
 * @param {string} path
 * @returns {boolean} False also for a path that cannot be read.
 */
function isFolder(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {string} file
 * @returns {boolean} True for a file that exists, or one that would sit under an existing folder other than
 *   a root, such as a missing module that Node names.
 */
function isPathOnDisk(file) {
  let folder = dirname(resolve(file));

  if (existsSync(file)) return true;
  while (dirname(folder) !== folder) {
    if (existsSync(folder)) return true;
    folder = dirname(folder);
  }

  return false;
}
