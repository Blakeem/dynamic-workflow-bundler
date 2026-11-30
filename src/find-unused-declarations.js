import { isFunctionNode, listNameChildren, listPatternIdentifiers, listTopLevelNames, readDeclaration } from './syntax-tree.js';
import { countLineBreaks } from './source-position.js';
import { walkScopes } from './walk-scopes.js';

/** @typedef {import('./load-sources.js').LoadedSource} LoadedSource */
/** @typedef {import('./syntax-tree.js').SyntaxNode} SyntaxNode */

/**
 * @typedef {object} TopLevelStatement
 * @property {number} start The offset of the first comment that leaves the built script with the statement,
 *   or of the statement when no comment does.
 * @property {number} end The offset just after the statement.
 * @property {string[]} names The names the statement declares when it can be an unused declaration. Empty for
 *   a statement that the build keeps whatever reads it.
 * @property {string[]} reads Each name of another statement's `names` that the statement reads.
 */

/**
 * @typedef {object} DeclarationContext
 * @property {Set<string>} importedNames The names that the module's imports bind.
 * @property {Set<string>} functionNames The names of the module's top-level function declarations.
 * @property {Map<string, number | null>} constantsAbove Each name a top-level `const` above the statement
 *   declares, with the bound readTextLength gives for its initializer, which is null for a name of a pattern.
 */

const EFFECT_FREE_UNARY_OPERATORS = new Set(['-', '+', '!']);
/** Is above the 2,097,152-byte source cap and far below V8's maximum string length, 2**29 - 24 on Node.js 24.22.1. */
const MAX_TEXT_LENGTH = 2 ** 24;
/** Is the longest Number-to-string form, such as -0.0000012345678901234567. */
const MAX_NUMBER_TEXT_LENGTH = 25;

/**
 * Lists each top-level statement of a module apart from an import and an export list, which name no
 * declaration. A statement can be an unused declaration when it is a named function declaration, a `const`
 * whose every declarator has a plain name and an effect-free initializer, or the default export of an
 * effect-free expression, which takes `defaultLocal` as its name.
 * @param {SyntaxNode} program
 * @param {string} text
 * @param {import('acorn').Comment[]} comments In source order.
 * @param {string} defaultLocal The name the build gives the default export of an expression.
 * @returns {TopLevelStatement[]} In source order.
 */
export function listTopLevelStatements(program, text, comments, defaultLocal) {
  const statements = program.body.filter((statement) => statement.type !== 'ImportDeclaration' && !isExportList(statement));
  const context = {
    importedNames: new Set(listTopLevelNames(program.body.filter((statement) => statement.type === 'ImportDeclaration'))),
    functionNames: new Set(statements.map(readDeclaration).filter((node) => node.type === 'FunctionDeclaration' && node.id).map((node) => node.id.name)),
    constantsAbove: new Map(),
  };
  const statementNames = statements.map((statement) => {
    const names = readCandidateNames(statement, defaultLocal, context);
    addConstants(readDeclaration(statement), context.constantsAbove);
    return names;
  });
  const candidateNames = new Set(statementNames.flat());

  return statements.map((statement, index) => ({
    start: statementNames[index].length === 0 ? statement.start : findRemovalStart(statement, text, comments),
    end: statement.end,
    names: statementNames[index],
    reads: listReads(statement, candidateNames, new Set(statementNames[index])),
  }));
}

/**
 * Names the unused declarations of the modules of one build. An import of any source names a needed export,
 * whether or not the importer reads it, and a namespace import needs every export of its module. A statement
 * that is no candidate, and a candidate with a needed name, is kept, and each name it reads is needed.
 * @param {LoadedSource[]} sources Every source of the build, the entry included.
 * @returns {Map<string, TopLevelStatement[]>} The unused declarations of each module by its real path, in
 *   source order.
 */
export function findUnusedDeclarations(sources) {
  const modules = new Map(sources.filter((source) => source.kind === 'module').map((source) => [source.file, source]));
  const neededNames = new Map([...modules.keys()].map((file) => [file, new Set()]));
  const unusedDeclarations = new Map();

  for (const importer of sources) {
    for (const { record, target } of importer.dependencies) {
      const exports = modules.get(target)?.analysis?.exports ?? [];
      for (const binding of record.bindings) {
        for (const exportRecord of exports.filter((each) => binding.imported === null || binding.imported === each.exported)) {
          neededNames.get(target).add(exportRecord.local);
        }
      }
    }
  }
  for (const [file, module] of modules) unusedDeclarations.set(file, listUnusedStatements(module.analysis.topLevelStatements, neededNames.get(file)));

  return unusedDeclarations;
}

/**
 * @param {TopLevelStatement[]} statements
 * @param {Set<string>} neededNames The export locals of the module that an import of a source of the build names.
 * @returns {TopLevelStatement[]}
 */
function listUnusedStatements(statements, neededNames) {
  const statementsByName = new Map(statements.flatMap((statement) => statement.names.map((name) => [name, statement])));
  const keptStatements = new Set(statements.filter((statement) => statement.names.length === 0));
  const pending = [...keptStatements];
  const keepName = (name) => {
    const statement = statementsByName.get(name);
    if (statement === undefined || keptStatements.has(statement)) return;
    keptStatements.add(statement);
    pending.push(statement);
  };

  for (const name of neededNames) keepName(name);
  while (pending.length > 0) {
    for (const name of pending.pop().reads) keepName(name);
  }

  return statements.filter((statement) => !keptStatements.has(statement));
}

/**
 * @param {SyntaxNode} statement
 * @returns {boolean} True for `export { ... }`, which the build removes and which reads no name.
 */
function isExportList(statement) {
  return statement.type === 'ExportNamedDeclaration' && statement.declaration === null;
}

/**
 * @param {SyntaxNode} statement
 * @param {string} defaultLocal
 * @param {DeclarationContext} context
 * @returns {string[]} The names the statement declares when it can be an unused declaration, else none.
 */
function readCandidateNames(statement, defaultLocal, context) {
  const declaration = readDeclaration(statement);
  const isNamedFunction = declaration.type === 'FunctionDeclaration' && declaration.id !== null;
  // readExport writes the default export of an expression as a const of defaultLocal with the expression as its initializer.
  const isDefaultExpression = statement.type === 'ExportDefaultDeclaration' && !isNamedFunction && declaration.type !== 'ClassDeclaration';
  const isConstant = declaration.type === 'VariableDeclaration' && declaration.kind === 'const';

  if (isNamedFunction) return [declaration.id.name];
  if (isDefaultExpression) return isEffectFree(declaration, context) ? [defaultLocal] : [];
  if (!isConstant) return [];
  const isEveryEffectFree = declaration.declarations.every((declarator) => declarator.id.type === 'Identifier' && isEffectFree(declarator.init, context));
  return isEveryEffectFree ? declaration.declarations.map((declarator) => declarator.id.name) : [];
}

/**
 * @param {SyntaxNode} declaration
 * @param {Map<string, number | null>} constantsAbove Takes each name a `const` declaration declares.
 */
function addConstants(declaration, constantsAbove) {
  if (declaration.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
  const textLengths = declaration.declarations.map((declarator) => (declarator.id.type === 'Identifier' ? readTextLength(declarator.init, constantsAbove) : null));

  declaration.declarations.forEach((declarator, index) => {
    for (const identifier of listPatternIdentifiers(declarator.id)) constantsAbove.set(identifier.name, textLengths[index]);
  });
}

/**
 * Evaluating an effect-free expression can neither throw nor run code, so leaving it out changes nothing.
 * @param {SyntaxNode} node
 * @param {DeclarationContext} context
 * @returns {boolean}
 */
function isEffectFree(node, context) {
  // A function is created, and its parameters and body are not evaluated.
  if (isFunctionNode(node)) return true;

  switch (node.type) {
    case 'Literal':
      return true;
    case 'TemplateLiteral':
    case 'BinaryExpression':
      return readTextLength(node, context.constantsAbove) !== null;
    case 'ObjectExpression':
      return node.properties.every((property) => property.type === 'Property' && !property.computed && isEffectFree(property.value, context));
    case 'ArrayExpression':
      return node.elements.every((element) => element === null || (element.type !== 'SpreadElement' && isEffectFree(element, context)));
    case 'UnaryExpression': {
      const isOnLiteral = EFFECT_FREE_UNARY_OPERATORS.has(node.operator) && node.argument.type === 'Literal';
      // A unary - or + on a regular expression runs its toString, which a module can replace, and + on a bigint throws a TypeError.
      const isConversionFree = node.operator === '!' || (node.argument.regex === undefined && !(node.operator === '+' && typeof node.argument.bigint === 'string'));
      return isOnLiteral && isConversionFree;
    }
    case 'Identifier':
      // Reading a name that the module does not declare throws when no global has it.
      return context.constantsAbove.has(node.name) || context.functionNames.has(node.name) || context.importedNames.has(node.name);
    default:
      return false;
  }
}

/**
 * A text expression gives a string or a number with no conversion that could run code, and with a length
 * bound that keeps it below V8's maximum string length. A name bound by an import is no text expression, since
 * the build does not follow it into the other module.
 * @param {SyntaxNode} node
 * @param {Map<string, number | null>} constantsAbove As DeclarationContext gives it.
 * @returns {number | null} An upper bound on the length of the text the expression gives, with
 *   MAX_NUMBER_TEXT_LENGTH for each number, or null when it is no text expression or the bound exceeds
 *   MAX_TEXT_LENGTH.
 */
function readTextLength(node, constantsAbove) {
  const partLengths = listPartLengths(node, constantsAbove);
  const length = partLengths.includes(null) ? null : partLengths.reduce((sum, partLength) => sum + partLength, 0);

  return length !== null && length <= MAX_TEXT_LENGTH ? length : null;
}

/**
 * @param {SyntaxNode} node
 * @param {Map<string, number | null>} constantsAbove
 * @returns {(number | null)[]} The length bound of each part of a text expression, with a null for a part
 *   that is no text expression.
 */
function listPartLengths(node, constantsAbove) {
  switch (node.type) {
    case 'Literal':
      if (typeof node.value === 'string') return [node.value.length];
      return [typeof node.value === 'number' ? MAX_NUMBER_TEXT_LENGTH : null];
    case 'TemplateLiteral':
      return [...node.quasis.map((quasi) => quasi.value.cooked.length), ...node.expressions.map((expression) => readTextLength(expression, constantsAbove))];
    case 'BinaryExpression':
      return node.operator === '+' ? [readTextLength(node.left, constantsAbove), readTextLength(node.right, constantsAbove)] : [null];
    case 'Identifier':
      return [constantsAbove.get(node.name) ?? null];
    default:
      return [null];
  }
}

/**
 * Finds the comments directly above a statement: each that starts on a line of its own and ends on the line
 * above the statement or above another such comment, with no blank line and no code between.
 * @param {SyntaxNode} statement
 * @param {string} text
 * @param {import('acorn').Comment[]} comments
 * @returns {number} The offset of the first such comment, or of the statement when none is.
 */
function findRemovalStart(statement, text, comments) {
  let start = statement.start;

  for (let index = comments.findLastIndex((comment) => comment.end <= statement.start); index >= 0; index -= 1) {
    const comment = comments[index];
    const gap = text.slice(comment.end, start);
    const lineHead = text.slice(text.lastIndexOf('\n', comment.start - 1) + 1, comment.start);
    if (gap.trim() !== '' || countLineBreaks(gap) !== 1 || lineHead.trim() !== '') break;
    start = comment.start;
  }

  return start;
}

/**
 * @param {SyntaxNode} statement
 * @param {Set<string>} candidateNames
 * @param {Set<string>} ownNames The names the statement declares, which are no read.
 * @returns {string[]} Each candidate name that the statement reads and that no inner scope declares again.
 */
function listReads(statement, candidateNames, ownNames) {
  const reads = new Set();
  const nameNodes = new WeakSet();

  walkScopes({ type: 'Program', body: [statement] }, (node, scopes) => {
    for (const child of listNameChildren(node)) nameNodes.add(child);
    if (node.type !== 'Identifier' || nameNodes.has(node) || ownNames.has(node.name) || !candidateNames.has(node.name)) return;
    if (!scopes.some((scope) => scope.has(node.name))) reads.add(node.name);
  });

  return [...reads];
}
