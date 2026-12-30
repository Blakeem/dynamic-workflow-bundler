import { API_REFUSED_CONSEQUENCE, API_REFUSED_ROOT_KEYWORDS, RUNTIME_GLOBAL_NAMES, RUNTIME_INHERITED_GLOBAL_NAMES } from './contract.js';
import { listFreeReferences } from './find-free-names.js';
import { createFinding } from './finding.js';
import { isStackOverflowError } from './is-stack-overflow-error.js';
import { readKeyName, readMetaObject } from './meta-statement.js';
import { readScope } from './module-scope.js';
import { findSyntaxErrorOffset, formatSyntaxErrorReason, isStackSpaceError, PARSE_OPTIONS, parseSource } from './parse-source.js';
import { isWithinBranch, readLoopPlaces } from './read-loop-places.js';
import { readPositionText } from './source-position.js';
import { EXPORT_TYPES, findDeepestNode, isFunctionNode, listChildNodes, listDeclaredNames, listNameChildren, listPatternIdentifiers, listPatternTargets } from './syntax-tree.js';
import { walkScopes } from './walk-scopes.js';

/** @typedef {import('./finding.js').Finding} Finding */
/** @typedef {import('./syntax-tree.js').SyntaxNode} SyntaxNode */
/** @typedef {(rule: string, message: string, offset: number, name?: string) => void} AddFinding `name` is the name the finding reports, for a rule whose fix depends on it. */
/** @typedef {import('./read-loop-places.js').Branch} Branch */
/** @typedef {import('./read-loop-places.js').LoopPlace} LoopPlace */
/**
 * @typedef {object} DefinedRange
 * @property {number} start The offset that a reference starts at or after.
 * @property {number} end The offset that a reference ends at or before.
 * @property {Branch | null} laterRoundBranch For a range that a later round runs after the write, the branch of the
 *   write, else null.
 */

export const SCRIPT_PARSER_DEPTH_MESSAGE = 'The script nests code deeper than the parser can read';
/** The message of the source-too-deep finding for a script that a tree walk or V8's compile overflows on. */
export const SCRIPT_TREE_DEPTH_MESSAGE = 'The script nests code deeper than dwfb can read';
// `&&=` writes a property only when it already holds a truthy value, so it never defines a name.
const NON_DEFINING_ASSIGNMENT = '&&=';
const IMMEDIATE_FUNCTION_TYPES = new Set(['FunctionExpression', 'ArrowFunctionExpression']);
const INVOKING_METHOD_NAMES = new Set(['call', 'apply']);
// A script can call a hoisted function above its text, so a write inside one has no known first place. The range
// also covers code that cannot call the function, since a missed read throws in the first simulation that reaches it.
const HOISTED_WRITE_RANGE = Object.freeze({ start: 0, end: Infinity, laterRoundBranch: null });
const NON_STRING_EXPRESSION_TYPES = new Set(['ArrayExpression', 'ObjectExpression', 'ArrowFunctionExpression', 'FunctionExpression', 'ClassExpression']);

// Each fact below was measured on Claude Code 2.1.332.
// The runtime refuses a script file larger than this.
export const SCRIPT_BYTE_LIMIT = 524288;
// The runtime refuses a variable name with this prefix, which its own code uses.
export const RUNTIME_RESERVED_PREFIX = '__wRg$';
// The runtime refuses a meta object that holds a key of one of these names, at any depth.
const RESERVED_META_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// The runtime checks these keys of meta and no other, each for a string of 1 or more characters.
const META_KEY_RULES = Object.freeze({ name: 'meta-name-invalid', description: 'meta-description-invalid' });
const RUNTIME_GLOBALS = new Set([...RUNTIME_GLOBAL_NAMES, ...RUNTIME_INHERITED_GLOBAL_NAMES]);

/**
 * Checks a workflow script's text against the contract, and reads no disk.
 * After a syntax-error or source-too-deep finding it reports only script-too-large, since the parser gave no
 * syntax tree, or the tree walks overflowed on it.
 * @param {string} text The script's text as the runtime reads it.
 * @param {string} file The path each finding names.
 * @param {number} [byteCount] The size of the script file in bytes. Defaults to the size of `text` as UTF-8.
 * @param {boolean} [isOverflowPlaced] Whether a source-too-deep finding from the parser names the place where
 *   the parser's stack ended, for a caller that maps the place to a source file, rather than the start of `text`.
 * @returns {Finding[]} Sorted by line, then column.
 */
export function checkContract(text, file, byteCount = Buffer.byteLength(text, 'utf8'), isOverflowPlaced = false) {
  const findings = [];
  const treeFindings = [];
  // The parser reads the raw text. A finding is placed as an editor shows it, with no byte order mark and a lone CR as a line break.
  const { positionText, markLength } = readPositionText(text);
  const placeFinding = (rule, message, offset, name = null) => createFinding(rule, message, file, positionText, Math.max(0, offset - markLength), name);
  const addFinding = (rule, message, offset) => findings.push(placeFinding(rule, message, offset));
  const addTreeFinding = (rule, message, offset, name) => treeFindings.push(placeFinding(rule, message, offset, name));
  let program = null;

  findings.push(...checkScriptSize(byteCount, file));

  try {
    program = parseSource(text, PARSE_OPTIONS);
  } catch (error) {
    if (!(error instanceof SyntaxError) || typeof error.pos !== 'number') throw error;
    const offset = isOverflowPlaced ? error.pos : findSyntaxErrorOffset(error);
    if (isStackSpaceError(error)) addFinding('source-too-deep', SCRIPT_PARSER_DEPTH_MESSAGE, offset);
    else addFinding('syntax-error', formatSyntaxErrorReason(error), offset);
  }

  if (program !== null) {
    try {
      checkProgram(program, addTreeFinding);
    } catch (error) {
      // Acorn parses a member or call chain in a loop, so a chain too deep for the recursive tree walks still parses.
      if (!isStackOverflowError(error)) throw error;
      treeFindings.length = 0;
      addTreeFinding('source-too-deep', SCRIPT_TREE_DEPTH_MESSAGE, findDeepestNode(program).start);
    }
  }

  return [...findings, ...treeFindings].sort((first, second) => first.line - second.line || first.column - second.column);
}

/**
 * Checks the size of a workflow script file against the runtime's limit, which the runtime of Claude Code 2.1.332
 * applies before it decodes the file. This rule alone needs no text, so it also serves a file larger than
 * READ_BYTE_LIMIT, which is too large to parse.
 * @param {number} byteCount The size of the script file in bytes.
 * @param {string} file The path the finding names.
 * @returns {Finding[]} The script-too-large finding at line 1, column 1, or none.
 */
export function checkScriptSize(byteCount, file) {
  if (byteCount <= SCRIPT_BYTE_LIMIT) return [];
  return [createFinding('script-too-large', `The script is ${formatScriptOversizeReason(byteCount)}`, file, '', 0)];
}

/**
 * @param {number} byteCount The size in bytes of a script larger than SCRIPT_BYTE_LIMIT.
 * @returns {string} The size and the runtime's limit, as a message that names the script puts them after it.
 */
export function formatScriptOversizeReason(byteCount) {
  return `${byteCount} bytes, which is more than the ${SCRIPT_BYTE_LIMIT} bytes the runtime reads`;
}

/**
 * The runtime checks the meta statement on its own and compiles only the text after it as the body, so the
 * body's rules read the statements after the meta statement, or every statement when it is missing.
 * @param {SyntaxNode} program
 * @param {AddFinding} addFinding
 */
function checkProgram(program, addFinding) {
  const metaObject = readMetaObject(program.body[0]);
  const bodyStatements = metaObject === null ? program.body : program.body.slice(1);

  if (metaObject === null) {
    addFinding('meta-not-first', 'The script does not start with export const meta = { ... }', program.body[0]?.start ?? 0);
  } else {
    checkMetaObject(metaObject, addFinding);
  }
  checkModuleStatements(bodyStatements, addFinding);
  checkBodyNodes({ ...program, body: bodyStatements }, addFinding);
}

/**
 * @param {SyntaxNode} metaObject
 * @param {AddFinding} addFinding
 */
function checkMetaObject(metaObject, addFinding) {
  const refusals = listMetaRefusals(metaObject);

  for (const { message, offset } of refusals) addFinding('meta-not-literal', message, offset);
  if (refusals.length > 0) return;

  for (const [key, rule] of Object.entries(META_KEY_RULES)) {
    // The runtime reads the object's value, where the last of two equal keys wins.
    const property = metaObject.properties.findLast((candidate) => readKeyName(candidate.key) === key);
    const value = property === undefined ? null : readStringValue(property.value);

    if (property === undefined) addFinding(rule, `The meta object has no ${key}`, metaObject.start);
    else if (value === null || value === '') addFinding(rule, `The meta object's ${key} is not a string of 1 or more characters`, property.value.start);
  }
}

/**
 * Lists each node of a meta value that the runtime refuses, outermost first, without reading below a
 * refused node.
 * @param {SyntaxNode} node
 * @returns {{ message: string, offset: number }[]}
 */
function listMetaRefusals(node) {
  const refuse = (message) => [{ message, offset: node.start }];

  switch (node.type) {
    case 'Literal':
      return [];
    case 'TemplateLiteral':
      return node.expressions.length === 0 ? [] : refuse('The meta object holds a template literal with a ${} slot');
    case 'ArrayExpression':
      return [
        ...(node.elements.includes(null) ? refuse('The meta object holds an array with a hole') : []),
        ...node.elements.filter((element) => element !== null).flatMap(listMetaRefusals),
      ];
    case 'ObjectExpression':
      return node.properties.flatMap(listPropertyRefusals);
    case 'SpreadElement':
      return refuse('The meta object holds a spread');
    case 'UnaryExpression':
      if (node.operator !== '-') return refuse(`The meta object holds the operator ${node.operator}, which is not a literal`);
      return isNumberLiteral(node.argument) ? [] : refuse('The meta object holds - before a value other than a number literal');
    case 'Identifier':
      return refuse(`The meta object reads ${node.name}, which is not a literal`);
    default:
      return refuse(`The meta object holds a node of type ${node.type}, which is not a literal`);
  }
}

/**
 * @param {SyntaxNode} property A Property or SpreadElement of an object literal.
 * @returns {{ message: string, offset: number }[]}
 */
function listPropertyRefusals(property) {
  const refuse = (message, node = property) => [{ message, offset: node.start }];
  const keyName = property.type === 'Property' && !property.computed ? readKeyName(property.key) : null;

  if (property.type === 'SpreadElement') return listMetaRefusals(property);
  if (property.computed) return refuse('The meta object holds a computed key');
  if (property.kind !== 'init') return refuse(`The meta object holds a ${property.kind} accessor`);
  if (property.method) return refuse('The meta object holds a method');

  return [
    ...(RESERVED_META_KEYS.has(keyName) ? refuse(`The meta object holds the key ${keyName}, which the runtime refuses`, property.key) : []),
    ...listMetaRefusals(property.value),
  ];
}

/**
 * @param {SyntaxNode} node
 * @returns {string | null} The string of a string literal or a template literal with no slot, else null.
 */
function readStringValue(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}

/**
 * @param {SyntaxNode} node
 * @returns {boolean}
 */
function isNumberLiteral(node) {
  return node.type === 'Literal' && typeof node.value === 'number';
}

/**
 * The runtime compiles the body as a function body, where an import and an export are syntax errors. An
 * export statement that declares meta is a misplaced or malformed meta statement, which meta-not-first reports.
 * @param {SyntaxNode[]} statements
 * @param {AddFinding} addFinding
 */
function checkModuleStatements(statements, addFinding) {
  for (const statement of statements) {
    const declaresMeta = statement.type === 'ExportNamedDeclaration' && statement.declaration !== null && listDeclaredNames(statement.declaration).includes('meta');

    if (statement.type === 'ImportDeclaration') addFinding('script-import', 'The script holds a static import', statement.start);
    else if (EXPORT_TYPES.has(statement.type) && !declaresMeta) addFinding('script-export', 'The script holds an export other than meta', statement.start);
  }
}

/**
 * Reports the body's code that the runtime refuses or that throws when it runs: import(), import.meta,
 * await using, a reserved name, the clock, the random source, code from strings, and a name the runtime
 * does not define. It also reports a schema of an agent() call that the API refuses. The clock, random and
 * eval checks read only the direct forms, at a global's name.
 * @param {SyntaxNode} bodyProgram The program with the body's statements alone.
 * @param {AddFinding} addFinding
 */
function checkBodyNodes(bodyProgram, addFinding) {
  const freeReferences = listFreeReferences(bodyProgram);
  const freeNodes = new Set(freeReferences);
  const nameNodes = new WeakSet();
  const visitedNodes = new WeakSet();
  const typeofOperands = new Set();
  const assignedNodes = new Set();
  const deferredNodes = new Set();
  const loopPlaces = readLoopPlaces(bodyProgram);
  const immediateFunctions = new WeakSet();
  const globalThisDefinedRanges = new Map();
  const isGlobal = (node, name) => node.type === 'Identifier' && node.name === name && freeNodes.has(node);
  // A tagged template calls its tag as a function call does.
  const isGlobalCall = (node, name) => (node.type === 'CallExpression' && isGlobal(node.callee, name)) || (node.type === 'TaggedTemplateExpression' && isGlobal(node.tag, name));
  const isGlobalMember = (node, objectName, propertyName) => node.type === 'MemberExpression' && isGlobal(node.object, objectName) && readMemberName(node) === propertyName;
  const readGlobalThisName = (target) => (target.type === 'MemberExpression' && isGlobal(target.object, 'globalThis') ? readMemberName(target) : null);
  // An instance field initializer runs at each `new`, as a function body runs at each call, and a static one runs with the class.
  // A function called where it is written, such as the scope a build wraps around a module, runs at that point unless it is async or a generator.
  const isDeferredChild = (node, child) => (isFunctionNode(node) && !immediateFunctions.has(node)) || (node.type === 'PropertyDefinition' && !node.static && child === node.value);
  const visit = (node, isDeferred, isHoisted) => {
    // Acorn shares one node between the two names of `export { a }`.
    if (visitedNodes.has(node)) return;
    visitedNodes.add(node);
    for (const child of listNameChildren(node)) nameNodes.add(child);
    if (isDeferred && node.type === 'Identifier') deferredNodes.add(node);

    if (node.type === 'ImportExpression') addFinding('import-dynamic', 'The script holds import()', node.start);
    if (node.type === 'MetaProperty' && node.meta.name === 'import') addFinding('import-meta', 'The script holds import.meta', node.start);
    if (node.type === 'VariableDeclaration' && node.kind === 'await using') addFinding('await-using', 'The script holds an await using declaration', node.start);
    if (node.type === 'Identifier' && !nameNodes.has(node) && node.name.startsWith(RUNTIME_RESERVED_PREFIX)) {
      addFinding('runtime-reserved-name', `The script names ${node.name}, which starts with ${RUNTIME_RESERVED_PREFIX}`, node.start);
    }
    if (isGlobalMember(node, 'Date', 'now')) addFinding('clock-unavailable', 'The script uses Date.now, which throws in the runtime when called', node.start);
    if (node.type === 'NewExpression' && isGlobal(node.callee, 'Date') && node.arguments.length === 0) {
      addFinding('clock-unavailable', 'The script calls new Date() with no argument, which throws in the runtime', node.start);
    }
    if (isGlobalCall(node, 'Date')) addFinding('clock-unavailable', 'The script calls Date() without new, which throws in the runtime', node.start);
    if (isGlobalMember(node, 'Math', 'random')) addFinding('random-unavailable', 'The script uses Math.random, which throws in the runtime when called', node.start);
    if (isGlobalCall(node, 'eval')) addFinding('eval-unavailable', 'The script calls eval, which throws in the runtime', node.start);
    if (isGlobalCall(node, 'Function') || (node.type === 'NewExpression' && isGlobal(node.callee, 'Function'))) {
      addFinding('eval-unavailable', 'The script calls Function, which throws in the runtime', node.start);
    }

    if (node.type === 'UnaryExpression' && node.operator === 'typeof') typeofOperands.add(node.argument);
    if (node.type === 'AssignmentExpression' && node.operator === '=') {
      for (const identifier of listPatternIdentifiers(node.left)) assignedNodes.add(identifier);
    }
    if ((node.type === 'ForInStatement' || node.type === 'ForOfStatement') && node.left.type !== 'VariableDeclaration') {
      for (const identifier of listPatternIdentifiers(node.left)) assignedNodes.add(identifier);
    }
    const definingWrite = readDefiningWrite(node, loopPlaces.get(node) ?? null, isHoisted);
    for (const target of definingWrite.targets) {
      const globalThisName = readGlobalThisName(target);
      if (globalThisName !== null) globalThisDefinedRanges.set(globalThisName, [...(globalThisDefinedRanges.get(globalThisName) ?? []), ...definingWrite.definedRanges]);
    }

    const immediateFunction = readImmediateFunction(node);
    if (immediateFunction !== null) immediateFunctions.add(immediateFunction);

    for (const child of listChildNodes(node)) visit(child, isDeferred || isDeferredChild(node, child), isHoisted || node.type === 'FunctionDeclaration');
  };

  visit(bodyProgram, false, false);
  checkUndefinedNames(freeReferences, { typeofOperands, assignedNodes, deferredNodes, loopPlaces, globalThisDefinedRanges }, addFinding);
  checkAgentSchemas(bodyProgram, (node) => node.type === 'CallExpression' && isGlobalCall(node, 'agent'), isGlobal, addFinding);
}

/**
 * @typedef {object} ModuleReference
 * A name that a const takes from a name of the top level, which may hold the scope of a module.
 * @property {string} scopeName The name of the top level.
 * @property {string | null} key The key of it that the const's pattern reads, or null for the value itself.
 */

/**
 * Reports each schema of an agent() call that the script writes as an object literal and that holds anyOf,
 * oneOf or allOf at its root. The literal sits in the call, in a const that the call names, or in a const of
 * the scope of a module that the call takes by an imported name or a member of a namespace. On Claude Code
 * 2.1.332 the runtime takes such a schema when it breaks no rule of the runtime's own, the API refuses the
 * request of the agent of the call, and agent() returns null.
 * The check reads source text alone, so a schema that only the running script gives gets no finding. It reads
 * a scope only in the exact form that a build writes, with the script's global Object and Symbol.
 * @param {SyntaxNode} bodyProgram The program with the body's statements alone.
 * @param {(node: SyntaxNode) => boolean} isAgentCall
 * @param {(node: SyntaxNode, name: string) => boolean} isGlobal
 * @param {AddFinding} addFinding
 */
function checkAgentSchemas(bodyProgram, isAgentCall, isGlobal, addFinding) {
  // walkScopes lists no top-level scope, so this set stands for it.
  const topLevelScope = new Set();
  /** @type {Map<Set<string>, Map<string, SyntaxNode>>} Each scope's names that a const gives an object literal, with that literal. */
  const objectConstantsByScope = new Map();
  /** @type {Map<Set<string>, Map<string, ModuleReference>>} */
  const moduleReferencesByScope = new Map();
  const moduleScopes = readModuleScopes(bodyProgram, isGlobal);
  const moduleNamesByStatement = new Map([...moduleScopes.values()].flatMap((moduleScope) => moduleScope.statements.map((statement) => [statement, moduleScope.name])));
  /** @type {Map<string, Set<string>>} The scope that walkScopes gives the top level of each module scope's function. */
  const functionScopesByModule = new Map();
  /** @type {Set<SyntaxNode>} */
  const schemaLiterals = new Set();
  /** @type {{ name: string, key: string | null, scope: Set<string> }[]} */
  const schemaNameReads = [];

  walkScopes(bodyProgram, (node, scopes) => {
    if (node.type === 'VariableDeclaration' && node.kind === 'const') {
      const scope = scopes.at(-1) ?? topLevelScope;
      if (moduleNamesByStatement.has(node)) functionScopesByModule.set(moduleNamesByStatement.get(node), scope);
      readConstants(node, readScopeMap(objectConstantsByScope, scope), readScopeMap(moduleReferencesByScope, scope), (name) => !scopes.some((each) => each.has(name)));
    }
    // After a spread argument, the source does not show which argument the options are.
    if (!isAgentCall(node) || node.arguments[0]?.type === 'SpreadElement') return;

    const schema = readSchemaExpression(node.arguments[1]);
    const isMemberRead = schema?.type === 'MemberExpression' && !schema.computed && schema.object.type === 'Identifier' && schema.property.type === 'Identifier';
    const name = schema?.type === 'Identifier' ? schema.name : isMemberRead ? schema.object.name : null;
    if (schema?.type === 'ObjectExpression') schemaLiterals.add(schema);
    if (name !== null) schemaNameReads.push({ name, key: isMemberRead ? schema.property.name : null, scope: scopes.findLast((scope) => scope.has(name)) ?? topLevelScope });
  });

  /**
   * @param {ModuleReference} start A reference with a key.
   * @returns {SyntaxNode | null} The object literal that the key of the module's scope gives, through each scope it passes.
   */
  const findModuleLiteral = (start) => {
    // A scope's name holds no space, so the text of a pair of scope and key is unique.
    const seenPairs = new Set();
    let reference = start;
    while (reference !== undefined && reference.key !== null) {
      const pair = `${reference.scopeName} ${reference.key}`;
      const local = moduleScopes.get(reference.scopeName)?.exports.get(reference.key);
      const functionScope = functionScopesByModule.get(reference.scopeName);
      if (local === undefined || functionScope === undefined || seenPairs.has(pair)) return null;
      seenPairs.add(pair);
      const schemaLiteral = objectConstantsByScope.get(functionScope)?.get(local);
      if (schemaLiteral !== undefined) return schemaLiteral;
      reference = moduleReferencesByScope.get(functionScope)?.get(local);
    }
    return null;
  };

  for (const { name, key, scope } of schemaNameReads) {
    const objectConstant = key === null ? objectConstantsByScope.get(scope)?.get(name) : undefined;
    const reference = moduleReferencesByScope.get(scope)?.get(name);
    // A name read takes a key that the const's pattern reads, and a member read takes the key of the member.
    const isFollowed = reference !== undefined && (key === null) !== (reference.key === null);
    const schemaLiteral = objectConstant ?? (isFollowed ? findModuleLiteral({ scopeName: reference.scopeName, key: key ?? reference.key }) : null);
    if (schemaLiteral !== null) schemaLiterals.add(schemaLiteral);
  }
  for (const schemaLiteral of schemaLiterals) {
    const keywordKey = findApiRefusedRootKey(schemaLiteral);
    if (keywordKey === null) continue;
    addFinding('schema-api-refused', `The script passes agent() a schema that holds ${readKeyName(keywordKey)} at its root, which the API refuses, ${API_REFUSED_CONSEQUENCE}`, keywordKey.start);
  }
}

/**
 * A scope that names a declared Object or Symbol may not give the scope's object, so it counts as no scope.
 * @param {SyntaxNode} bodyProgram
 * @param {(node: SyntaxNode, name: string) => boolean} isGlobal
 * @returns {Map<string, import('./module-scope.js').ModuleScope>} Each top-level scope of a module, by its name.
 */
function readModuleScopes(bodyProgram, isGlobal) {
  const moduleScopes = new Map();

  for (const statement of bodyProgram.body) {
    const moduleScope = readScope(statement);
    if (moduleScope !== null && moduleScope.globalNames.every((node) => isGlobal(node, node.name))) moduleScopes.set(moduleScope.name, moduleScope);
  }

  return moduleScopes;
}

/**
 * @template T
 * @param {Map<Set<string>, Map<string, T>>} mapsByScope
 * @param {Set<string>} scope
 * @returns {Map<string, T>} The scope's map, which it adds when the scope has none.
 */
function readScopeMap(mapsByScope, scope) {
  if (!mapsByScope.has(scope)) mapsByScope.set(scope, new Map());
  return mapsByScope.get(scope);
}

/**
 * Records each name of a const declaration that gets an object literal, and each name that it takes from a
 * name of the top level, by the name itself or by a key of an object pattern.
 * @param {SyntaxNode} declaration A const declaration.
 * @param {Map<string, SyntaxNode>} objectConstants
 * @param {Map<string, ModuleReference>} moduleReferences
 * @param {(name: string) => boolean} isTopLevelName Whether a name read at the declaration resolves at the top level.
 */
function readConstants(declaration, objectConstants, moduleReferences, isTopLevelName) {
  for (const { id, init } of declaration.declarations) {
    const objectLiteral = id.type === 'Identifier' ? readObjectLiteral(init) : null;
    if (objectLiteral !== null) objectConstants.set(id.name, objectLiteral);
    if (init?.type !== 'Identifier' || !isTopLevelName(init.name)) continue;
    if (id.type === 'Identifier') moduleReferences.set(id.name, { scopeName: init.name, key: null });
    if (id.type !== 'ObjectPattern') continue;
    for (const property of id.properties) {
      const key = readPatternKey(property);
      if (key !== null) moduleReferences.set(property.value.name, { scopeName: init.name, key });
    }
  }
}

/**
 * A build writes a default export as `{ default: <expression> }.default`.
 * @param {SyntaxNode | null | undefined} init
 * @returns {SyntaxNode | null} An object literal, or the object literal of that form, else null.
 */
function readObjectLiteral(init) {
  if (init?.type === 'ObjectExpression') return init;
  const isDefaultMember = init?.type === 'MemberExpression' && !init.computed && init.property.type === 'Identifier' && init.property.name === 'default' && init.object.type === 'ObjectExpression';
  const [property, ...otherProperties] = isDefaultMember ? init.object.properties : [];
  const isDefaultWrapper = property !== undefined && otherProperties.length === 0 && readPlainKeyName(property) === 'default';
  return isDefaultWrapper && property.value.type === 'ObjectExpression' ? property.value : null;
}

/**
 * @param {SyntaxNode} property A Property or RestElement of an object pattern.
 * @returns {string | null} The key of a property with a plain key, a string key or `["__proto__"]` and a plain
 *   name as its value with no default, else null.
 */
function readPatternKey(property) {
  if (property.type !== 'Property' || property.value.type !== 'Identifier') return null;
  if (property.computed) return property.key.type === 'Literal' && property.key.value === '__proto__' ? '__proto__' : null;
  return readKeyName(property.key);
}

/**
 * The last `schema` property of the options decides, as on the runtime, unless a later spread or computed key
 * may replace it.
 * @param {SyntaxNode | undefined} options The second argument of an agent() call.
 * @returns {SyntaxNode | null} The value of the options' `schema` property, or null when the source does not show it.
 */
function readSchemaExpression(options) {
  if (options?.type !== 'ObjectExpression') return null;
  const schemaIndex = options.properties.findLastIndex((property) => readPlainKeyName(property) === 'schema');

  if (schemaIndex === -1 || options.properties.slice(schemaIndex + 1).some(isUnreadProperty)) return null;
  return options.properties[schemaIndex].value;
}

/**
 * A spread or a computed key may give a keyword before it the value undefined, which the JSON copy of the
 * schema leaves out, and so may a value that is no array literal. On Claude Code 2.1.332 agent() throws before
 * any agent starts for a keyword whose value is no array of 1 or more items, and for a root type other than
 * 'object', so the API never sees such a schema.
 * @param {SyntaxNode} schemaLiteral An object literal.
 * @returns {SyntaxNode | null} The key of the first anyOf, oneOf or allOf at the root, in source order, that
 *   no spread, computed key or later key of the same name follows and whose value is an array literal with an
 *   item, or null for none or for a literal whose root type the source shows is not 'object'.
 */
function findApiRefusedRootKey(schemaLiteral) {
  const { properties } = schemaLiteral;
  const lastUnreadIndex = properties.findLastIndex(isUnreadProperty);
  const keywordIndexes = API_REFUSED_ROOT_KEYWORDS.map((keyword) => properties.findLastIndex((property) => readPlainKeyName(property) === keyword));
  const readIndexes = keywordIndexes.filter((index) => index > lastUnreadIndex && hasArrayLiteralWithItem(properties[index]));

  if (readIndexes.length === 0 || isRootTypeRefused(properties, lastUnreadIndex)) return null;
  return properties[Math.min(...readIndexes)].key;
}

/**
 * @param {SyntaxNode} property A Property of an object literal.
 * @returns {boolean} True for a value that is an array literal holding an item that is no spread. A spread
 *   item may add nothing, and an empty list breaks the runtime's compile.
 */
function hasArrayLiteralWithItem(property) {
  const { value } = property;
  return value.type === 'ArrayExpression' && value.elements.some((element) => element !== null && element.type !== 'SpreadElement');
}

/**
 * @param {SyntaxNode[]} properties The properties of a schema literal.
 * @param {number} lastUnreadIndex The index of the last spread or computed key, or -1 for none.
 * @returns {boolean} True when the source shows that the root `type` is not 'object': no `type` key and no
 *   spread or computed key that may give one, or a last `type` key that no spread or computed key follows and
 *   whose value the source shows is not the string 'object'.
 */
function isRootTypeRefused(properties, lastUnreadIndex) {
  const typeIndex = properties.findLastIndex((property) => readPlainKeyName(property) === 'type');

  if (lastUnreadIndex > typeIndex) return false;
  if (typeIndex === -1) return true;
  // A getter may return 'object'. A method's value is a function, which the runtime refuses as the root type.
  const { kind, value } = properties[typeIndex];
  return kind === 'init' && isOtherThanObjectText(value);
}

/**
 * @param {SyntaxNode} value An expression.
 * @returns {boolean} True for a literal or a template with no placeholder whose value is not the string
 *   'object', and for an array, object, function or class.
 */
function isOtherThanObjectText(value) {
  if (value.type === 'Literal') return value.value !== 'object';
  if (value.type === 'TemplateLiteral') return value.expressions.length === 0 && value.quasis[0].value.cooked !== 'object';
  return NON_STRING_EXPRESSION_TYPES.has(value.type);
}

/**
 * @param {SyntaxNode} property A Property or SpreadElement of an object literal.
 * @returns {string | null} The key written as a name or a string, else null.
 */
function readPlainKeyName(property) {
  return property.type === 'Property' && !property.computed ? readKeyName(property.key) : null;
}

/**
 * @param {SyntaxNode} property A Property or SpreadElement of an object literal.
 * @returns {boolean} True for a spread or a computed key, whose effect on the object the source does not show.
 */
function isUnreadProperty(property) {
  return property.type === 'SpreadElement' || property.computed;
}

/**
 * Reads the function whose body a node runs at once: the function a call, a tagged template, `.call` or
 * `.apply` invokes where it is written, or the function `new` constructs there. An arrow function is no
 * constructor, an async body may pause at an await, and a generator body waits for next(), so none counts.
 * @param {SyntaxNode} node
 * @returns {SyntaxNode | null}
 */
function readImmediateFunction(node) {
  const isInvokingMember = node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && INVOKING_METHOD_NAMES.has(readMemberName(node.callee));
  let invoked = null;

  if (isInvokingMember) invoked = node.callee.object;
  else if (node.type === 'CallExpression') invoked = node.callee;
  else if (node.type === 'TaggedTemplateExpression') invoked = node.tag;
  else if (node.type === 'NewExpression' && node.callee.type === 'FunctionExpression') invoked = node.callee;

  if (invoked === null || !IMMEDIATE_FUNCTION_TYPES.has(invoked.type) || invoked.async || invoked.generator) return null;
  return invoked;
}

/**
 * Reports the first counted reference to each name that no declaration binds and the runtime does not
 * define. The operand of typeof does not throw, so it does not count. A name the script writes as a property
 * of globalThis is taken as defined in the code below such a write in the text, or in the body of a for-in or
 * for-of loop that writes the name as its target, so a reference there does not count, even where a loop runs it
 * first. Neither does a reference that may run after the write. Such a reference sits inside a function that is not
 * called where it is written, an async or generator function, or an instance field initializer, or in the repeated
 * parts of a loop around the write, which a later round runs again. A reference that only the loop would exempt
 * counts when its branch of the loop holds the write, since the first round to reach the write then runs the
 * reference while the name may have no value. A name that a function declaration writes this way is taken as defined
 * everywhere in the script.
 * @param {SyntaxNode[]} freeReferences In source order.
 * @param {{ typeofOperands: Set<SyntaxNode>, assignedNodes: Set<SyntaxNode>, deferredNodes: Set<SyntaxNode>, loopPlaces: Map<SyntaxNode, LoopPlace>, globalThisDefinedRanges: Map<string, DefinedRange[]> }} referenceFacts
 *   `globalThisDefinedRanges` maps each name to the ranges of code that may run after a write to it as a property
 *   of globalThis.
 *   `deferredNodes` holds each identifier inside a function that is not called where it is written, an async or
 *   generator function, or an instance field initializer.
 *   `loopPlaces` maps each node in the repeated parts of a loop to its place in the loop.
 * @param {AddFinding} addFinding
 */
function checkUndefinedNames(freeReferences, referenceFacts, addFinding) {
  const reportedNames = new Set();
  const isDefinedThroughGlobalThis = (identifier) => {
    const definedRanges = referenceFacts.globalThisDefinedRanges.get(identifier.name);
    const isReachedFirst = ({ laterRoundBranch }) => laterRoundBranch !== null && isWithinBranch(laterRoundBranch, referenceFacts.loopPlaces.get(identifier).branch);
    const isInDefinedRange = (range) => identifier.start >= range.start && identifier.end <= range.end && !isReachedFirst(range);
    return definedRanges !== undefined && (referenceFacts.deferredNodes.has(identifier) || definedRanges.some(isInDefinedRange));
  };
  const isCounted = (identifier) => !RUNTIME_GLOBALS.has(identifier.name) && !referenceFacts.typeofOperands.has(identifier) && !isDefinedThroughGlobalThis(identifier);

  for (const identifier of freeReferences.filter(isCounted)) {
    if (reportedNames.has(identifier.name)) continue;
    reportedNames.add(identifier.name);
    const verb = referenceFacts.assignedNodes.has(identifier) ? 'assigns' : 'reads';
    addFinding('global-undefined', formatUndefinedNameMessage(identifier.name, verb), identifier.start, identifier.name);
  }
}

/**
 * @param {string} name
 * @param {'reads' | 'assigns'} verb
 * @returns {string}
 */
function formatUndefinedNameMessage(name, verb) {
  if (name === 'meta') return `The script ${verb} meta, which the runtime does not define after the meta statement`;
  if (name === 'arguments') return `The script ${verb} arguments where no function binds it`;
  return `The script ${verb} ${name}, which the runtime does not define`;
}

/**
 * Reads the targets that a node writes, and creates when they are missing, with the ranges of code in which
 * each one may hold a value: the code below the write in the text, and each repeated part of the outermost loop
 * around it, since a later round runs the code above the write after it. A for-in or for-of loop writes its target
 * before each run of its body and never when it visits nothing, so its body takes the place of the code below the
 * write. A write inside a function declaration has the entire script as its range.
 * @param {SyntaxNode} node
 * @param {LoopPlace | null} loopPlace Null for a node that no loop repeats.
 * @param {boolean} isHoisted Whether the node sits inside a function declaration, at any depth.
 * @returns {{ targets: SyntaxNode[], definedRanges: DefinedRange[] }}
 */
function readDefiningWrite(node, loopPlace, isHoisted) {
  const isLoop = node.type === 'ForInStatement' || node.type === 'ForOfStatement';
  let targets = [];
  let firstRange = { start: node.end, end: Infinity };
  let laterRanges = [];

  if (node.type === 'AssignmentExpression' && node.operator === '=') targets = listPatternTargets(node.left);
  else if (node.type === 'AssignmentExpression' && node.operator !== NON_DEFINING_ASSIGNMENT) targets = [node.left];
  else if (node.type === 'UpdateExpression') targets = [node.argument];
  else if (isLoop && node.left.type !== 'VariableDeclaration') targets = listPatternTargets(node.left);

  if (targets.length === 0) return { targets, definedRanges: [] };
  if (isHoisted) return { targets, definedRanges: [HOISTED_WRITE_RANGE] };
  if (isLoop) firstRange = { start: node.body.start, end: node.body.end };
  if (loopPlace !== null) laterRanges = loopPlace.repeatedParts.map(({ start, end }) => ({ start, end, laterRoundBranch: loopPlace.branch }));
  return { targets, definedRanges: [{ ...firstRange, laterRoundBranch: null }, ...laterRanges] };
}

/**
 * @param {SyntaxNode} node A MemberExpression.
 * @returns {string | null} The property name of `a.b`, of `a['b']` or of a template literal with no slot in brackets, else null.
 */
function readMemberName(node) {
  if (!node.computed) return node.property.type === 'Identifier' ? node.property.name : null;
  return readStringValue(node.property);
}
