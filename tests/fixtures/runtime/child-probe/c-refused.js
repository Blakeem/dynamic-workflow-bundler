export const meta = { name: 'c-refused', description: 'Calls agent() with a schema the runtime refuses. Starts no agent.' }
try { await agent('x', { schema: { type: 'array' } }); return 'started' } catch (error) { return 'threw ' + (error && error.name) }
