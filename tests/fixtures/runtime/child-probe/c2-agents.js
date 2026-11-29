export const meta = { name: 'c2-agents', description: 'Calls agent() with a schema the runtime refuses, under a phase. Starts no agent.', phases: [{ title: 'Child phase' }] }
const seen = []
const tryAgent = async (label) => { try { await agent('x', { label, schema: { type: 'array' } }); seen.push(label + ' started') } catch (error) { seen.push(label + ' threw ' + (error && error.name)) } }
await tryAgent('child:before phase')
phase('Child phase')
log('child log one')
console.log('child console line')
await tryAgent('child:in phase')
await parallel([() => tryAgent('child:parallel 1'), () => tryAgent('child:parallel 2')])
return { seen, budgetTotal: String(budget.total), remaining: String(budget.remaining()), argsEcho: args }
