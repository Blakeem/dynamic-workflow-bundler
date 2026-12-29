import { isFunctionNode, listChildNodes } from './syntax-tree.js';

/** @typedef {import('./syntax-tree.js').SyntaxNode} SyntaxNode */
/** @typedef {{ outer: Branch | null }} Branch Code of a loop that a round may skip while it runs other code of the loop, or the entire loop, with the branch around it. */
/** @typedef {{ node: SyntaxNode, outer: JumpContainer | null }} JumpContainer A loop, switch, labeled statement or function that a jump inside it can name, with the one around it, up to the outermost loop. */
/**
 * @typedef {object} LoopPlace
 * @property {SyntaxNode[]} repeatedParts The parts of the outermost loop around the node that each round runs again.
 * @property {Branch} branch The innermost branch that holds the node.
 * @property {JumpContainer} container The innermost jump container that holds the node.
 * @property {boolean} isErrorCaught Whether the outermost loop can go on after an error at the node.
 */

const LOOP_TYPES = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);
// The parts that each round of a loop runs again. The `init` of a `for` loop and the `right` of a for-in or for-of
// loop run once.
const REPEATED_LOOP_KEYS = ['left', 'test', 'update', 'body'];
const JUMP_TYPES = new Set(['BreakStatement', 'ContinueStatement', 'ReturnStatement']);
const LOGICAL_ASSIGNMENTS = new Set(['&&=', '||=', '??=']);

/**
 * Reads the place of each node that a loop repeats, which tells whether a round can reach one node without another.
 * @param {SyntaxNode} program
 * @returns {Map<SyntaxNode, LoopPlace>} Holds no node outside the repeated parts of a loop.
 */
export function readLoopPlaces(program) {
  const loopPlaces = new Map();
  const findLoops = (node) => {
    const repeatedParts = LOOP_TYPES.has(node.type) ? listRepeatedParts(node) : [];
    const place = { repeatedParts, branch: { outer: null }, container: { node, outer: null }, isErrorCaught: false };

    for (const child of listChildNodes(node)) {
      if (repeatedParts.includes(child)) placeNode(child, isSkippableChild(node, child) ? enterBranch(place) : place, loopPlaces);
      else findLoops(child);
    }
  };

  findLoops(program);
  return loopPlaces;
}

/**
 * @param {Branch} branch
 * @param {Branch} otherBranch
 * @returns {boolean} True when the other branch is the branch or one around it, so that no round reaches the code of
 *   the branch without the code of the other branch above it.
 */
export function isWithinBranch(branch, otherBranch) {
  for (let current = /** @type {Branch | null} */ (branch); current !== null; current = current.outer) {
    if (current === otherBranch) return true;
  }
  return false;
}

/**
 * @param {SyntaxNode} loop
 * @returns {SyntaxNode[]}
 */
function listRepeatedParts(loop) {
  return REPEATED_LOOP_KEYS.map((key) => loop[key]).filter((part) => part !== undefined && part !== null);
}

/**
 * Records the place of a node and of each node below it. The parts stay those of the outermost loop, since its
 * rounds repeat the loops inside it. They hold for a function too, since a call of it in the loop also runs before
 * the next round.
 * @param {SyntaxNode} node
 * @param {LoopPlace} place
 * @param {Map<SyntaxNode, LoopPlace>} loopPlaces
 * @returns {Set<SyntaxNode>} The nodes around the node whose rest a jump inside the node can skip.
 */
function placeNode(node, place, loopPlaces) {
  const innerPlace = isJumpContainer(node) ? { ...place, container: { node, outer: place.container } } : place;
  const jumpTarget = JUMP_TYPES.has(node.type) ? findJumpTarget(node, place.container) : null;
  let jumpTargets = new Set();

  loopPlaces.set(node, place);
  if (node.type === 'TryStatement') jumpTargets = placeTryStatement(node, innerPlace, loopPlaces);
  else if (node.type === 'SwitchStatement') jumpTargets = placeSwitchStatement(node, innerPlace, loopPlaces);
  else if (node.type === 'ForInStatement' || node.type === 'ForOfStatement') jumpTargets = placeVisitingLoop(node, innerPlace, loopPlaces);
  else jumpTargets = placeInOrder(listChildNodes(node), node, innerPlace, loopPlaces);

  if (jumpTarget !== null) jumpTargets.add(jumpTarget);
  jumpTargets.delete(node);
  return jumpTargets;
}

/**
 * Places children of one node that run one after the other. A jump that leaves a child skips the children after it.
 * @param {SyntaxNode[]} children
 * @param {SyntaxNode} node
 * @param {LoopPlace} place
 * @param {Map<SyntaxNode, LoopPlace>} loopPlaces
 * @returns {Set<SyntaxNode>} The targets of the jumps that leave a child.
 */
function placeInOrder(children, node, place, loopPlaces) {
  const jumpTargets = new Set();
  let currentPlace = place;

  for (const child of children) {
    const childTargets = placeNode(child, isSkippableChild(node, child) ? enterBranch(currentPlace) : currentPlace, loopPlaces);
    for (const target of childTargets) jumpTargets.add(target);
    if (childTargets.size > 0 && currentPlace === place) currentPlace = enterBranch(place);
  }
  return jumpTargets;
}

/**
 * A for-in or for-of loop inside another loop runs neither its head pattern nor its body when it visits nothing.
 * @param {SyntaxNode} loop
 * @param {LoopPlace} place
 * @param {Map<SyntaxNode, LoopPlace>} loopPlaces
 * @returns {Set<SyntaxNode>} The targets of the jumps that leave a part of the loop.
 */
function placeVisitingLoop(loop, place, loopPlaces) {
  placeNode(loop.right, place, loopPlaces);
  return placeInOrder([loop.left, loop.body], loop, enterBranch(place), loopPlaces);
}

/**
 * A round runs the tests in order up to the first match, and then the code of the matching case and of each case that
 * it falls through to.
 * @param {SyntaxNode} switchStatement
 * @param {LoopPlace} place
 * @param {Map<SyntaxNode, LoopPlace>} loopPlaces
 * @returns {Set<SyntaxNode>} The targets of the jumps that leave a case.
 */
function placeSwitchStatement(switchStatement, place, loopPlaces) {
  const jumpTargets = new Set();
  let testPlace = place;
  let isFallThroughPossible = false;

  placeNode(switchStatement.discriminant, place, loopPlaces);
  for (const { test, consequent } of switchStatement.cases) {
    const lastType = consequent.at(-1)?.type;

    if (test !== null) placeNode(test, testPlace, loopPlaces);
    for (const target of placeInOrder(consequent, switchStatement, enterBranch(isFallThroughPossible ? place : testPlace), loopPlaces)) jumpTargets.add(target);
    if (test !== null && testPlace === place) testPlace = enterBranch(place);
    isFallThroughPossible = !JUMP_TYPES.has(lastType) && lastType !== 'ThrowStatement';
  }
  return jumpTargets;
}

/**
 * The finalizer runs after each jump and each error, so nothing in the block or the handler skips it. A jump out of
 * the finalizer drops the error, and the loop goes on. An error that nothing catches ends the loop.
 * @param {SyntaxNode} tryStatement
 * @param {LoopPlace} place
 * @param {Map<SyntaxNode, LoopPlace>} loopPlaces
 * @returns {Set<SyntaxNode>} The targets of the jumps that leave a part of the statement.
 */
function placeTryStatement(tryStatement, place, loopPlaces) {
  const { block, handler, finalizer } = tryStatement;
  const finalizerTargets = finalizer === null ? new Set() : placeNode(finalizer, place, loopPlaces);
  const isHandlerErrorCaught = place.isErrorCaught || finalizerTargets.size > 0;
  const isBlockErrorCaught = isHandlerErrorCaught || handler !== null;
  const blockTargets = placeNode(block, isBlockErrorCaught ? { ...enterBranch(place), isErrorCaught: true } : place, loopPlaces);
  const handlerTargets = handler === null ? new Set() : placeNode(handler, { ...enterBranch(place), isErrorCaught: isHandlerErrorCaught }, loopPlaces);

  return new Set([...blockTargets, ...handlerTargets, ...finalizerTargets]);
}

/**
 * @param {LoopPlace} place
 * @returns {LoopPlace} The place of code in a new branch.
 */
function enterBranch(place) {
  return { ...place, branch: { outer: place.branch } };
}

/**
 * @param {SyntaxNode} node
 * @param {SyntaxNode} child A child of the node.
 * @returns {boolean} True for a child that a round can skip with no jump and no error and still run other code of the
 *   loop that the child does not hold.
 */
function isSkippableChild(node, child) {
  switch (node.type) {
    case 'IfStatement':
    case 'ConditionalExpression':
      return child !== node.test;
    case 'LogicalExpression':
    case 'AssignmentPattern':
      return child === node.right;
    case 'AssignmentExpression':
      return child === node.right && LOGICAL_ASSIGNMENTS.has(node.operator);
    case 'ForStatement':
      // The first round of the loop runs the body before the update.
      return child === node.update || (child === node.body && !isAlwaysTrue(node.test));
    case 'WhileStatement':
      return child === node.body && !isAlwaysTrue(node.test);
    case 'MemberExpression':
      return child === node.property && isOptionalLink(node);
    case 'CallExpression':
      return child !== node.callee && isOptionalLink(node);
    default:
      return false;
  }
}

/**
 * @param {SyntaxNode | null} test The test of a loop, or null for a `for` loop with none.
 * @returns {boolean} True when the source shows that the test never ends the loop.
 */
function isAlwaysTrue(test) {
  return test === null || (test.type === 'Literal' && Boolean(test.value));
}

/**
 * @param {SyntaxNode} node A MemberExpression or CallExpression.
 * @returns {boolean} True when a `?.` at the node or before it in its chain can skip the node.
 */
function isOptionalLink(node) {
  let link = node;

  while (link.type === 'MemberExpression' || link.type === 'CallExpression') {
    if (link.optional) return true;
    link = link.type === 'MemberExpression' ? link.object : link.callee;
  }
  return false;
}

/**
 * @param {SyntaxNode} node
 * @returns {boolean}
 */
function isJumpContainer(node) {
  return LOOP_TYPES.has(node.type) || node.type === 'SwitchStatement' || node.type === 'LabeledStatement' || isFunctionNode(node);
}

/**
 * @param {SyntaxNode} jump A break, continue or return statement.
 * @param {JumpContainer} container The innermost one around the jump.
 * @returns {SyntaxNode | null} The node whose rest the jump skips, which for a continue is the body of its loop, or
 *   null for a jump that ends the outermost loop.
 */
function findJumpTarget(jump, container) {
  const label = jump.label?.name ?? null;
  let loop = null;

  for (let current = /** @type {JumpContainer | null} */ (container); current !== null; current = current.outer) {
    const { node } = current;
    const isLoop = LOOP_TYPES.has(node.type);
    const isNamed = label === null ? isLoop || (jump.type === 'BreakStatement' && node.type === 'SwitchStatement') : node.type === 'LabeledStatement' && node.label.name === label;
    const isTarget = jump.type === 'ReturnStatement' ? isFunctionNode(node) : isNamed;

    if (isLoop) loop = node;
    if (isTarget && jump.type !== 'ContinueStatement') return current.outer === null ? null : node;
    if (isTarget) return loop.body;
  }
  // The label of the outermost loop sits outside it, so no container holds it.
  return jump.type === 'ContinueStatement' ? loop.body : null;
}
