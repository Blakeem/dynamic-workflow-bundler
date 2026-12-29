/**
 * @param {string} file A real path.
 * @param {string} otherFile A real path that names `file` in the same or another letter case.
 * @returns {string} The end of a message for two paths that name one file only where file names ignore letter case.
 */
export function formatCaseNote(file, otherFile) {
  return file === otherFile ? '' : ' where file names ignore letter case';
}

/**
 * @param {string} pathLabel The path the command would write, such as `The flow map file docs/flow.md`.
 * @param {string} nestedLabel The other path, such as `the flow map file docs/flow of the script flow.js`.
 * @param {string} file The real path of `pathLabel`.
 * @param {string} nestedFile The real path of `nestedLabel`, which findNestedFile found for `file`.
 * @returns {string} The message of `dwfb build`, `dwfb map` and `dwfb snapshot` for two files of which one would need
 *   the other to be a folder.
 */
export function formatNestedFileConflict(pathLabel, nestedLabel, file, nestedFile) {
  const [outerFile, innerFile] = file.length < nestedFile.length ? [file, nestedFile] : [nestedFile, file];

  return `${pathLabel} and ${nestedLabel} cannot both exist, since the path of one is inside the other${formatCaseNote(outerFile, innerFile.slice(0, outerFile.length))}`;
}

/**
 * @param {string} pathLabel The path the command would write, such as `The flow map file docs/flow.md`.
 * @param {string} configFile The config file the command read, as the messages name it.
 * @param {string} caseNote What formatCaseNote gives for the two real paths.
 * @returns {string} The message of `dwfb build`, `dwfb map` and `dwfb snapshot` for a write that would replace the config file.
 */
export function formatConfigFileConflict(pathLabel, configFile, caseNote) {
  return `${pathLabel} names the config file ${configFile}${caseNote}, which the write would replace`;
}
