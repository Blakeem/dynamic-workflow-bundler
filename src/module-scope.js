import { isFunctionNode, listChildNodes } from './syntax-tree.js';

/** @typedef {import('./syntax-tree.js').SyntaxNode} SyntaxNode */

/**
 * @typedef {object} ModuleScope
 * @property {string} name The constant that holds the scope's object.
 * @property {SyntaxNode[]} statements The statements of the scope's function, the closing return included.
 * @property {Map<string, string>} exports Each key of the scope's object with the name it holds.
 * @property {SyntaxNode[]} globalNames The `Object` and `Symbol` names of the form, which give the globals
 *   only when the script declares neither name where the form names it.
 */

/**
 * Writes the text of a scope before the module's code: `const <scope name> = Object.freeze(Object.defineProperty((() => {`
 * and the module's imported names. The freeze and the tag sit outside the scope, so a module that declares
 * its own Object or Symbol cannot reach them.
 * @param {string} scopeName
 * @param {string} bindings The module's imported names as one line of statements, or '' for none.
 * @returns {string}
 */
export function formatScopeOpening(scopeName, bindings) {
  return `const ${scopeName} = Object.freeze(Object.defineProperty((() => {${bindings === '' ? '' : ` ${bindings}`}\n`;
}

/**
 * Writes the text of a scope after the module's code: the return of the scope's object and the close of the
 * form that formatScopeOpening opens.
 * @param {string} exportNames The properties of the scope's object after `__proto__: null`, or '' for none.
 * @returns {string}
 */
export function formatScopeClosing(exportNames) {
  return `return { __proto__: null${exportNames === '' ? '' : `, ${exportNames}`} }; })(), Symbol.toStringTag, { value: 'Module' }));\n`;
}

/**
 * Reads a statement as the scope of one module, in the exact form that formatScopeOpening and
 * formatScopeClosing write. The name of the constant plays no part.
 * @param {SyntaxNode} statement A top-level statement of a syntax tree.
 * @returns {ModuleScope | null} Null for any statement that differs from the form.
 */
export function readScope(statement) {
  if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const' || statement.declarations.length !== 1) return null;
  const { id, init } = statement.declarations[0];
  const freezeArguments = readMemberCallArguments(init, 'Object', 'freeze', 1);
  const defineArguments = freezeArguments === null ? null : readMemberCallArguments(freezeArguments[0], 'Object', 'defineProperty', 3);
  if (id.type !== 'Identifier' || defineArguments === null) return null;
  const [scopeCall, tagKey, descriptor] = defineArguments;
  const scopeFunction = scopeCall.type === 'CallExpression' && scopeCall.arguments.length === 0 ? scopeCall.callee : null;
  if (!isScopeFunction(scopeFunction) || !isPlainMember(tagKey, 'Symbol', 'toStringTag') || !isModuleTag(descriptor)) return null;

  const statements = scopeFunction.body.body;
  const closing = statements.at(-1);
  if (closing?.type !== 'ReturnStatement' || closing.argument?.type !== 'ObjectExpression' || statements.slice(0, -1).some(holdsOwnReturn)) return null;
  const [prototypeProperty, ...exportProperties] = closing.argument.properties;
  if (!isNullPrototype(prototypeProperty)) return null;
  const exports = new Map();
  for (const property of exportProperties) {
    const key = readExportKey(property);
    if (key === null || property.value.type !== 'Identifier') return null;
    exports.set(key, property.value.name);
  }

  return { name: id.name, statements, exports, globalNames: [init.callee.object, freezeArguments[0].callee.object, tagKey.object] };
}

/**
 * @param {SyntaxNode | null | undefined} node
 * @param {string} objectName
 * @param {string} propertyName
 * @param {number} argumentCount
 * @returns {SyntaxNode[] | null} The arguments of a call of `<objectName>.<propertyName>` with this many arguments.
 */
function readMemberCallArguments(node, objectName, propertyName, argumentCount) {
  const isCall = node?.type === 'CallExpression' && isPlainMember(node.callee, objectName, propertyName) && node.arguments.length === argumentCount;
  return isCall ? node.arguments : null;
}

/**
 * @param {SyntaxNode} node
 * @param {string} objectName
 * @param {string} propertyName
 * @returns {boolean} True for `<objectName>.<propertyName>` with no brackets.
 */
function isPlainMember(node, objectName, propertyName) {
  return node.type === 'MemberExpression' && !node.computed && node.object.type === 'Identifier' && node.object.name === objectName
    && node.property.type === 'Identifier' && node.property.name === propertyName;
}

/**
 * An async function returns a promise in place of the object, and a parameter may shadow a name that the
 * module's code reads.
 * @param {SyntaxNode | null} node
 * @returns {boolean}
 */
function isScopeFunction(node) {
  return node?.type === 'ArrowFunctionExpression' && !node.async && node.params.length === 0 && node.body.type === 'BlockStatement';
}

/**
 * @param {SyntaxNode} node
 * @returns {boolean} True for `{ value: 'Module' }`.
 */
function isModuleTag(node) {
  if (node.type !== 'ObjectExpression' || node.properties.length !== 1) return false;
  const [property] = node.properties;
  return isPlainProperty(property) && property.key.type === 'Identifier' && property.key.name === 'value'
    && property.value.type === 'Literal' && property.value.value === 'Module';
}

/**
 * @param {SyntaxNode | undefined} property
 * @returns {boolean} True for `__proto__: null`, which gives the object no prototype.
 */
function isNullPrototype(property) {
  return property !== undefined && isPlainProperty(property) && property.key.type === 'Identifier' && property.key.name === '__proto__'
    && property.value.type === 'Literal' && property.value.raw === 'null';
}

/**
 * @param {SyntaxNode} property A Property or SpreadElement of an object literal.
 * @returns {boolean} True for a key and a value with no brackets, method, getter or setter.
 */
function isPlainProperty(property) {
  return property.type === 'Property' && property.kind === 'init' && !property.method && !property.computed;
}

/**
 * A plain `__proto__` key sets the prototype of an object literal, so the form writes that key as `["__proto__"]`.
 * @param {SyntaxNode} property A Property or SpreadElement of the scope's object.
 * @returns {string | null} The key written as a name, a string or `["__proto__"]`, else null.
 */
function readExportKey(property) {
  if (property.type !== 'Property') return null;
  if (property.computed) return property.key.type === 'Literal' && property.key.value === '__proto__' ? '__proto__' : null;
  const key = property.key.type === 'Identifier' ? property.key.name : property.key.value;
  return typeof key === 'string' && key !== '__proto__' ? key : null;
}

/**
 * @param {SyntaxNode} node
 * @returns {boolean} True when the node holds a return statement outside every function inside it.
 */
function holdsOwnReturn(node) {
  if (node.type === 'ReturnStatement') return true;
  if (isFunctionNode(node)) return false;
  return listChildNodes(node).some(holdsOwnReturn);
}
