export const meta = { name: 'dwfb-runtime-probe', description: 'Reports how the Workflow runtime behaves, for dwfb probe --check. Starts no agent on the Claude Code version that dwfb simulates.' }
const facts = {}
const read = (holder, key) => holder[key]
const Clock = read(globalThis, 'Date')
{
  const out = {}
  const tryRun = async (key, run) => {
    try { const value = await run(); out[key] = 'ok: ' + (typeof value === 'string' ? value : JSON.stringify(value)) } catch (error) { out[key] = 'threw ' + (error && error.name) + ': ' + (error && error.message) + ' | type ' + typeof error }
  }
  await tryRun('budget keys', () => Object.keys(budget).join(','))
  await tryRun('budget remaining', () => String(budget.remaining()))
  await tryRun('budget total', () => String(budget.total))
  await tryRun('args typeof', () => typeof args)
  await tryRun('args value', () => String(args))
  await tryRun('workflow number', () => workflow(5))
  await tryRun('workflow nothing', () => workflow())
  await tryRun('workflow empty object', () => workflow({}))
  await tryRun('phase return', () => String(phase('x')))
  await tryRun('log return', () => String(log('probe line')))
  await tryRun('parallel sync values', () => parallel([() => 1, () => 'two', () => undefined, () => null]))
  await tryRun('parallel nested', () => parallel([() => parallel([() => 1]), () => 2]))
  await tryRun('parallel thunk rejects', () => parallel([() => Promise.reject(new Error('r')), () => 3]))
  await tryRun('parallel thunk throws string', () => parallel([() => { throw 'text' }]))
  await tryRun('pipeline empty items', () => pipeline([]))
  await tryRun('pipeline undefined stage result', () => pipeline([1, 2], () => undefined, (previous) => String(previous)))
  await tryRun('pipeline stage returns null then next stage', () => pipeline([1], () => null, (previous) => 'after ' + String(previous)))
  await tryRun('pipeline no arguments', () => pipeline())
  await tryRun('agent no arguments type', () => typeof agent)
  await tryRun('agent schema array', () => agent('x', { schema: [] }))
  await tryRun('console keys', () => Object.keys(console).join(','))
  await tryRun('setTimeout zero order', () => new Promise((resolve) => { const order = []; setTimeout(() => { order.push('timer'); resolve(order.join(',')) }, 0); Promise.resolve().then(() => order.push('microtask')) }))
  await tryRun('globalThis is frozen', () => String(Object.isFrozen(globalThis)) + ' ' + String(Object.isExtensible(globalThis)))
  await tryRun('agent is frozen', () => String(Object.isFrozen(agent)) + ' ' + agent.name + ' ' + agent.length)
  await tryRun('function names', () => [parallel.name, pipeline.name, phase.name, log.name, workflow.name].join(','))
  for (const key of Object.keys(out)) facts['values: ' + key] = out[key]
}
{
  const out = {}
  const tryRun = async (key, run) => {
    try { const value = await run(); out[key] = 'ok: ' + (typeof value === 'string' ? value : JSON.stringify(value)) } catch (error) { out[key] = 'threw ' + (error && error.name) + ': ' + (error && error.message) + ' | instanceof Error ' + (error instanceof Error) + ' | constructor ' + (error && error.constructor && error.constructor.name) }
  }
  const big = Array.from({ length: 4097 }, () => () => 1)
  await tryRun('parallel promises', () => parallel([Promise.resolve(1)]))
  await tryRun('parallel string', () => parallel('x'))
  await tryRun('parallel nothing', () => parallel())
  await tryRun('parallel 4097', () => parallel(big))
  await tryRun('pipeline string items', () => pipeline('ab', (value) => value))
  await tryRun('pipeline stage not function', () => pipeline([1], 5))
  await tryRun('pipeline 4097', () => pipeline(big.map(() => 1), (value) => value))
  await tryRun('date now computed', () => read(Clock, 'now')())
  await tryRun('math random computed', () => read(read(globalThis, 'Math'), 'random')())
  await tryRun('eval', () => read(globalThis, 'eval')('1'))
  await tryRun('agent schema string', () => agent('x', { schema: 'x' }))
  await tryRun('agent schema root array type', () => agent('x', { schema: { type: 'array' } }))
  const results = await parallel([() => [1], () => ({ a: 1 })])
  const piped = await pipeline([1], () => ({ a: [1] }))
  await tryRun('parallel result realm', () => [results instanceof Array, Array.isArray(results), Object.getPrototypeOf(results) === Array.prototype, results[0] instanceof Array, results[1] instanceof Object, Object.getPrototypeOf(results[1]) === Object.prototype, results[1].constructor === Object])
  await tryRun('pipeline result realm', () => [piped instanceof Array, piped[0] instanceof Object, piped[0].a instanceof Array, Object.getPrototypeOf(piped[0]) === Object.prototype])
  await tryRun('budget realm', () => [budget instanceof Object, budget.spent instanceof Function, typeof budget.spent(), Object.isFrozen(budget)])
  await tryRun('function realm', () => [agent instanceof Function, parallel instanceof Function, log instanceof Function, Object.getPrototypeOf(parallel) === Function.prototype])
  await tryRun('parallel promise realm', () => { const pending = parallel([]); return [pending instanceof Promise, typeof pending.then, Object.prototype.toString.call(pending)] })
  await tryRun('setTimeout string', () => typeof setTimeout('1', 0))
  await tryRun('setTimeout id', () => { const id = setTimeout(() => {}, 0); const type = typeof id; clearTimeout(id); return type })
  await tryRun('setTimeout extra arguments', () => new Promise((resolve) => setTimeout((first, second) => resolve([first, second]), 0, 'a', 'b')))
  await tryRun('setTimeout no delay', () => new Promise((resolve) => setTimeout(() => resolve('fired'))))
  await tryRun('clearTimeout cancels', () => new Promise((resolve) => { const id = setTimeout(() => resolve('fired'), 5); clearTimeout(id); setTimeout(() => resolve('cancelled'), 30) }))
  await tryRun('console log return', () => String(console.log('to console')))
  await tryRun('log number', () => log(5))
  await tryRun('log array', () => log([1, 2]))
  await tryRun('log two arguments', () => log('first', 'second'))
  await tryRun('log undefined', () => log(undefined))
  await tryRun('log null', () => log(null))
  await tryRun('phase number', () => phase(5))
  for (const key of Object.keys(out)) facts['names: ' + key] = out[key]
}
{
  const out = {}
  const describe = (value) => {
    if (value === undefined) return '<undefined>'
    if (value === null) return 'null'
    if (typeof value === 'function') return '<function>'
    if (typeof value === 'bigint') return '<bigint ' + String(value) + '>'
    if (typeof value === 'symbol') return '<symbol>'
    if (typeof value !== 'object') return typeof value + ' ' + String(value)
    const tag = Object.prototype.toString.call(value)
    const keys = Object.keys(value)
    return tag + ' {' + keys.map((key) => key + ': ' + describe(value[key])).join(', ') + '}'
  }
  const tryRun = async (key, run) => {
    try { out[key] = 'ok: ' + describe(await run()) } catch (error) { out[key] = 'threw ' + (error && error.name) + ': ' + (error && error.message) }
  }
  const shared = { a: 1 }
  class Point { constructor() { this.x = 1 } get y() { return 2 } }
  await tryRun('parallel identity', async () => String((await parallel([() => shared]))[0] === shared))
  await tryRun('parallel function value', () => parallel([() => () => 1]))
  await tryRun('parallel object with function', () => parallel([() => ({ f() {}, kept: 1 })]))
  await tryRun('parallel object with undefined', () => parallel([() => ({ u: undefined, kept: 1 })]))
  await tryRun('parallel date', () => parallel([() => new Date(0)]))
  await tryRun('parallel map', () => parallel([() => new Map([[1, 2]])]))
  await tryRun('parallel set', () => parallel([() => new Set([1])]))
  await tryRun('parallel class instance', () => parallel([() => new Point()]))
  await tryRun('parallel nan and infinity', () => parallel([() => NaN, () => Infinity, () => -0]))
  await tryRun('parallel bigint', () => parallel([() => 1n]))
  await tryRun('parallel symbol', () => parallel([() => Symbol('s')]))
  await tryRun('parallel error value', () => parallel([() => new Error('e')]))
  await tryRun('parallel circular', () => parallel([() => { const o = {}; o.self = o; return o }]))
  await tryRun('parallel sparse array', () => parallel([() => [1, , 3]]))
  await tryRun('parallel toJSON', () => parallel([() => ({ toJSON() { return 'via toJSON' } })]))
  await tryRun('parallel sparse thunks', () => parallel([() => 1, , () => 3]))
  await tryRun('parallel thunk not function', () => parallel([() => 1, 2]))
  await tryRun('parallel order', async () => { const order = []; await parallel([() => new Promise((resolve) => setTimeout(() => { order.push('slow'); resolve() }, 20)), () => { order.push('fast') }]); return order.join(',') })
  await tryRun('parallel runs thunks in same tick', async () => { const order = []; const pending = parallel([() => { order.push('thunk') }]); order.push('after call'); await pending; return order.join(',') })
  await tryRun('pipeline identity', async () => String((await pipeline([shared], (value) => value))[0] === shared))
  await tryRun('pipeline stage identity', async () => { let same = null; await pipeline([shared], (value) => value, (value, item) => { same = value === shared && item === shared }); return String(same) })
  await tryRun('pipeline final undefined', () => pipeline([1], () => undefined))
  await tryRun('pipeline final function', () => pipeline([1], () => () => 1))
  await tryRun('pipeline null skips later stages', async () => { const seen = []; const result = await pipeline([1], () => null, (value) => { seen.push('stage 2 ran with ' + String(value)); return 'two' }); return JSON.stringify(result) + ' ' + seen.join(',') })
  await tryRun('pipeline undefined keeps later stages', async () => { const seen = []; const result = await pipeline([1], () => undefined, (value) => { seen.push('stage 2 ran with ' + String(value)); return 'two' }); return JSON.stringify(result) + ' ' + seen.join(',') })
  await tryRun('pipeline false keeps later stages', async () => { const seen = []; const result = await pipeline([1], () => false, (value) => { seen.push('stage 2 ran with ' + String(value)); return 'two' }); return JSON.stringify(result) + ' ' + seen.join(',') })
  await tryRun('pipeline throw skips later stages', async () => { const seen = []; const result = await pipeline([1, 2], (value) => { if (value === 1) throw new Error('x'); return value }, (value) => { seen.push('stage 2 ran with ' + String(value)); return 'two' }); return JSON.stringify(result) + ' ' + seen.join(',') })
  await tryRun('pipeline items sparse', () => pipeline([1, , 3], (value) => String(value)))
  await tryRun('pipeline order', async () => { const order = []; await pipeline([1, 2], (value) => { order.push('s1 i' + value); return value }, (value) => { order.push('s2 i' + value); return value }); return order.join(' ') })
  await tryRun('pipeline index and item', () => pipeline(['a', 'b'], (value, item, index) => value + item + index, (value, item, index) => value + '|' + item + index))
  await tryRun('log object', () => log({ a: 1 }))
  await tryRun('phase twice', () => { phase('One'); phase('One'); return 'done' })
  for (const key of Object.keys(out)) facts['boundary: ' + key] = out[key]
}
{
  const trySchema = async (key, schema, nameOnly) => {
    try { await agent("This is a measurement. Call no tool. Answer with the one word done.", { label: 'schema:' + key, schema, effort: 'low' }); facts['schema: ' + key] = 'started' } catch (error) { facts['schema: ' + key] = 'threw ' + (error && error.name) + (nameOnly ? '' : ': ' + (error && error.message)) }
  }
  await trySchema("true", true, false)
  await trySchema("one", 1, false)
  await trySchema("empty object", {}, false)
  await trySchema("root type list with object", {"type":["object","null"],"properties":{"a":{"type":"string"}}}, false)
  await trySchema("root type array with an unknown keyword", {"type":"array","fooBar":1}, false)
  await trySchema("no root type with an unknown keyword", {"fooBar":1}, false)
  await trySchema("unknown keyword", {"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"fooBar":1}, false)
  await trySchema("two unknown keywords", {"type":"object","properties":{"a":{"type":"string","zeta":1}},"required":["a"],"alpha":1}, false)
  await trySchema("unknown keyword and a wrong keyword form", {"type":"object","properties":[],"fooBar":1}, false)
  await trySchema("unknown type name", {"type":"object","properties":{"a":{"type":"strng"}}}, false)
  await trySchema("prefixItems", {"type":"object","properties":{"a":{"type":"string"},"t":{"type":"array","prefixItems":[{"type":"string"}]}},"required":["a"]}, false)
  await trySchema("unevaluatedProperties", {"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"unevaluatedProperties":false}, false)
  await trySchema("dependentRequired", {"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"dependentRequired":{"a":["a"]}}, false)
  await trySchema("dependentSchemas", {"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"dependentSchemas":{"a":{"type":"object"}}}, false)
  await trySchema("minContains", {"type":"object","properties":{"a":{"type":"string"},"t":{"type":"array","contains":{"type":"string"},"minContains":1}},"required":["a"]}, false)
  await trySchema("example", {"type":"object","properties":{"a":{"type":"string","example":"x"}},"required":["a"]}, false)
  await trySchema("vendor keyword x-note", {"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"x-note":"n"}, false)
  await trySchema("schema uri draft 2020-12", {"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"$schema":"https://json-schema.org/draft/2020-12/schema"}, false)
  await trySchema("schema uri draft-06", {"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"$schema":"http://json-schema.org/draft-06/schema#"}, false)
  await trySchema("schema uri draft-04", {"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"$schema":"http://json-schema.org/draft-04/schema#"}, false)
  await trySchema("required with a key twice", {"type":"object","properties":{"a":{"type":"string"}},"required":["a","a"]}, false)
  await trySchema("required that is a string", {"type":"object","properties":{"a":{"type":"string"}},"required":"a"}, false)
  await trySchema("minimum that is a string", {"type":"object","properties":{"a":{"type":"string"},"n":{"type":"number","minimum":"1"}},"required":["a"]}, false)
  await trySchema("enum with no value", {"type":"object","properties":{"a":{"type":"string"},"e":{"type":"string","enum":[]}},"required":["a"]}, false)
  await trySchema("properties that is a list", {"type":"object","properties":[]}, false)
  await trySchema("ref that names no place", {"type":"object","properties":{"a":{"$ref":"#/definitions/nope"}},"required":["a"]}, false)
  await trySchema("ref to another document", {"type":"object","properties":{"a":{"$ref":"https://example.com/other.json"}},"required":["a"]}, false)
  await trySchema("nullable with no type", {"type":"object","properties":{"a":{"nullable":true}},"required":["a"]}, false)
  await trySchema("pattern that is no regular expression", {"type":"object","properties":{"a":{"type":"string","pattern":"("}},"required":["a"]}, true)
  await trySchema("self ref under properties", {"type":"object","properties":{"a":{"$ref":"#/properties/a"}},"required":["a"]}, false)
  await trySchema("definitions loop under properties", {"type":"object","definitions":{"x":{"$ref":"#/definitions/y"},"y":{"$ref":"#/definitions/x"}},"properties":{"a":{"$ref":"#/definitions/x"}},"required":["a"]}, false)
}
{
  const tryFact = (key, run) => { try { facts[key] = 'ok: ' + String(run()) } catch (error) { facts[key] = 'threw ' + (error && error.name) + ': ' + (error && error.message) } }
  tryFact('globals: own names', () => Object.getOwnPropertyNames(globalThis).sort().join(','))
  tryFact('globals: inherited names', () => { const names = []; for (let holder = Object.getPrototypeOf(globalThis); holder !== null; holder = Object.getPrototypeOf(holder)) names.push(...Object.getOwnPropertyNames(holder)); return [...new Set(names)].sort().join(',') })
  tryFact('clock: Date.now', () => read(Clock, 'now')())
  tryFact('clock: new Date with no argument', () => new Clock().getTime())
  tryFact('clock: Date called with no argument', () => typeof Clock())
  tryFact('clock: new Date with an argument', () => new Clock(0).getTime())
  tryFact('random: Math.random', () => read(read(globalThis, 'Math'), 'random')())
}
return { probe: 'dwfb-runtime-probe', version: 1, facts }
