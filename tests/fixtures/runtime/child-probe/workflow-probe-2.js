export const meta = { name: 'dwfb-workflow-probe-2', description: 'Measures how workflow() carries errors, return values, paths and phases of a child. Starts no agent.', phases: [{ title: 'Parent phase' }] }
const facts = {}
const child = (name) => ({ scriptPath: args.dir + '/' + name })
const tryRun = async (key, run) => {
  try { const value = await run(); facts[key] = 'ok: ' + (typeof value === 'string' ? value : JSON.stringify(value)) } catch (error) { facts[key] = 'threw ' + (error && error.name) + ': ' + (error && error.message) + ' | type ' + typeof error + ' | keys ' + (error !== null && typeof error === 'object' ? Object.keys(error).join(',') + ' | code ' + String(error.code) + ' | cause ' + typeof error.cause + ' | stack ' + typeof error.stack : 'none') }
}
const describe = (value) => typeof value + ' ' + Object.prototype.toString.call(value) + ' ' + (typeof value === 'object' || typeof value === 'string' || typeof value === 'number' ? JSON.stringify(value) : String(typeof value === 'symbol' ? 'symbol' : value))
for (const kind of ['custom', 'object', 'plain object', 'null', 'number', 'cause', 'rejects', 'nested call']) await tryRun('child throws ' + kind, () => workflow(child('c2-throws.js'), { kind }))
for (const kind of ['function', 'symbol', 'bigint', 'circular', 'map', 'nan', 'promise', 'string', 'null', 'array', 'toJSON', 'class', 'nothing']) await tryRun('child returns ' + kind, async () => describe(await workflow(child('c2-returns.js'), { kind })))
await tryRun('relative path from the working directory', () => workflow({ scriptPath: args.relative }, 'relative'))
await tryRun('path with backslashes', () => workflow({ scriptPath: (args.dir + '/c-return.js').split('/').join(String.fromCharCode(92)) }, 'backslash'))
await tryRun('path with dot segments', () => workflow({ scriptPath: args.dir + '/./../child-probe/c-return.js' }, 'dots'))
await tryRun('path of a folder', () => workflow({ scriptPath: args.dir }))
await tryRun('path that is empty', () => workflow({ scriptPath: '' }))
await tryRun('name that is empty', () => workflow(''))
await tryRun('name of the child by its meta name', () => workflow('c-return'))
await tryRun('name of this script', () => workflow('dwfb-workflow-probe-2'))
await tryRun('this script by path', () => workflow({ scriptPath: args.dir + '/workflow-probe-2.js' }, args))
phase('Parent phase')
log('parent log before child')
await tryRun('child with agents and a phase', () => workflow(child('c2-agents.js'), { n: 1 }))
log('parent log after child')
await tryRun('agent after child', () => agent('x', { label: 'parent:after child', schema: { type: 'array' } }))
await tryRun('order of a child start', async () => { const order = []; const pending = workflow(child('c-undefined.js')).then(() => order.push('child done')); order.push('after call'); await Promise.resolve(); order.push('after one microtask'); await pending; return order.join(',') })
await tryRun('two children at once', async () => { const results = await Promise.all([workflow(child('c2-agents.js'), 'a'), workflow(child('c2-agents.js'), 'b')]); return results.map((result) => result.argsEcho + ':' + result.seen.length) })
return { probe: 'dwfb-workflow-probe-2', version: 1, facts }
