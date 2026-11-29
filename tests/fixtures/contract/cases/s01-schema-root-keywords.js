export const meta = { name: 'p', description: 'd' }
const quick = { model: 'haiku', effort: 'low' }
const PROMPT = 'This is a measurement. Call StructuredOutput with exactly the JSON input {"a":"x"} and do nothing else.'
const ONE_OF_SCHEMA = { type: 'object', oneOf: [{ properties: { a: { type: 'string' } } }, { properties: { b: { type: 'string' } } }] }
const out = {}
const attempt = async (name, f) => { try { const v = await f(); out[name] = 'ok: ' + (JSON.stringify(v) ?? String(v)).slice(0, 160) } catch (e) { out[name] = 'threw ' + (e && e.constructor && e.constructor.name) + ': ' + String(e && e.message).slice(0, 400) } }
await attempt('anyOf literal', () => agent(PROMPT, { ...quick, schema: { type: 'object', anyOf: [{ properties: { a: { type: 'string' } } }, { properties: { b: { type: 'string' } } }] } }))
await attempt('oneOf constant', () => agent(PROMPT, { ...quick, schema: ONE_OF_SCHEMA }))
await attempt('allOf literal', () => agent(PROMPT, { ...quick, schema: { type: 'object', allOf: [{ properties: { a: { type: 'string' } } }] } }))
await attempt('anyOf under a property', () => agent(PROMPT, { ...quick, schema: { type: 'object', properties: { a: { anyOf: [{ type: 'string' }, { type: 'number' }] } }, required: ['a'] } }))
return out
