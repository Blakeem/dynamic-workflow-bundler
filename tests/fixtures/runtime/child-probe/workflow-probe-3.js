export const meta = { name: 'dwfb-workflow-probe-3', description: 'Measures how workflow() copies args to a child. Starts no agent.' }
const facts = {}
const child = { scriptPath: args.dir + '/c3-args.js' }
const tryRun = async (key, run) => {
  try { facts[key] = 'ok: ' + String(await run()) } catch (error) { facts[key] = 'threw ' + (error && error.name) + ': ' + (error && error.message) + ' | instanceof Error ' + (error instanceof Error) }
}
class Box { constructor() { this.x = 1 } get y() { return 2 } }
const cases = {
  'bigint': 5n, 'bigint in object': { big: 5n }, 'symbol': Symbol('s'), 'symbol in object': { s: Symbol('s'), kept: 1 }, 'nan and infinity': [NaN, Infinity, -0],
  'map': new Map([[1, 2]]), 'set in object': { set: new Set([1]) }, 'class instance': new Box(), 'toJSON': { toJSON() { return { from: 'toJSON' } }, kept: 1 },
  'sparse array': [1, , 3], 'undefined in array': [1, undefined, () => 1], 'undefined': undefined, 'null': null, 'nested undefined': { a: { b: undefined, c: null } },
  'error value': new TypeError('as value'), 'regexp': /x/g, 'string object': new String('boxed'), 'null prototype': Object.assign(Object.create(null), { a: 1 }),
  'typed array': new Uint8Array([1, 2]), 'promise': Promise.resolve(1), 'deep': { a: { b: { c: { d: { e: [1, { f: 2 }] } } } } },
}
for (const [key, value] of Object.entries(cases)) await tryRun('args ' + key, () => workflow(child, value))
await tryRun('args frozen stays frozen', () => workflow(child, Object.freeze({ a: 1 })))
await tryRun('third argument ignored', () => workflow(child, 'second', 'third'))
return { probe: 'dwfb-workflow-probe-3', version: 1, facts }
