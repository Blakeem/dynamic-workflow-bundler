export const meta = { name: 'c-nested', description: 'Calls workflow() from a child. Calls no agent.' }
try { const value = await workflow({ scriptPath: args.path }, { n: 2 }); return 'ok: ' + JSON.stringify(value) } catch (error) { return 'threw ' + (error && error.name) + ': ' + (error && error.message) }
