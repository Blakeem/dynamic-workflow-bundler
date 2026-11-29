export const meta = { name: 'dwfb-workflow-probe', description: 'Measures how workflow() runs a child script. Starts no agent.' }
const facts = {}
const child = (name) => ({ scriptPath: args.dir + '/' + name })
const tryRun = async (key, run) => {
  try { const value = await run(); facts[key] = 'ok: ' + (typeof value === 'string' ? value : JSON.stringify(value)) } catch (error) { facts[key] = 'threw ' + (error && error.name) + ': ' + (error && error.message) + ' | instanceof Error ' + (error instanceof Error) + ' | type ' + typeof error }
}
const passed = { n: 1, list: [1], nested: { a: [2] }, undef: undefined, fn() {} }
let returned = null
await tryRun('return value', async () => { returned = await workflow(child('c-return.js'), passed); return returned })
await tryRun('return value keys', () => Object.keys(returned).join(','))
await tryRun('return value realm', () => [returned instanceof Object, Object.getPrototypeOf(returned) === Object.prototype, Array.isArray(returned.list), returned.list instanceof Array, returned.echo === passed, returned.echo.list === passed.list, 1 in returned.list, typeof returned.fn, 'undef' in returned, Object.isFrozen(returned)])
await tryRun('no args', () => workflow(child('c-return.js')))
await tryRun('args null', () => workflow(child('c-return.js'), null))
await tryRun('args string', () => workflow(child('c-return.js'), 'text'))
await tryRun('args number', () => workflow(child('c-return.js'), 5))
await tryRun('args array', () => workflow(child('c-return.js'), [1, 2]))
await tryRun('args function', () => workflow(child('c-return.js'), () => 1))
await tryRun('args circular', () => { const loop = {}; loop.self = loop; return workflow(child('c-return.js'), loop) })
await tryRun('child throws error', () => workflow(child('c-throw.js')))
await tryRun('child throws string', () => workflow(child('c-throw-string.js')))
await tryRun('nested workflow', () => workflow(child('c-nested.js'), { path: args.dir + '/c-return.js' }))
globalThis.parentMark = 1
await tryRun('child globals', () => workflow(child('c-globals.js')))
await tryRun('child mark after', () => typeof globalThis.childMark)
await tryRun('parent own names', () => String(Object.getOwnPropertyNames(globalThis).length))
await tryRun('syntax error child', () => workflow(child('c-syntax.js')))
await tryRun('no meta child', () => workflow(child('c-nometa.js')))
await tryRun('second export child', () => workflow(child('c-export.js')))
await tryRun('relative path', () => workflow({ scriptPath: 'c-return.js' }))
await tryRun('scriptPath number', () => workflow({ scriptPath: 5 }))
await tryRun('scriptPath with extra key', () => workflow({ scriptPath: args.dir + '/c-undefined.js', other: 1 }))
await tryRun('undefined return', async () => typeof (await workflow(child('c-undefined.js'))))
const mutable = { list: [1] }
await tryRun('child mutates args', () => workflow(child('c-mutate.js'), mutable))
await tryRun('parent args after', () => JSON.stringify(mutable))
await tryRun('child refused schema', () => workflow(child('c-refused.js')))
await tryRun('parallel children', () => parallel([() => workflow(child('c-return.js'), 1), () => workflow(child('c-throw.js')), () => workflow(child('c-return.js'), 3)]))
await tryRun('pipeline child', () => pipeline([1, 2], (value) => workflow(child('c-return.js'), value)))
await tryRun('workflow return type', () => { const pending = workflow(child('c-undefined.js')); return [pending instanceof Promise, typeof pending.then, Object.prototype.toString.call(pending)] })
await tryRun('budget spent after', () => String(budget.spent()))
await tryRun('same child twice', async () => [await workflow(child('c-return.js'), 1), await workflow(child('c-return.js'), 2)].map((value) => value.echo))
return { probe: 'dwfb-workflow-probe', version: 1, facts }
