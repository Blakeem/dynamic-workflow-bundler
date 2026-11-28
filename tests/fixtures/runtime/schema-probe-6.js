export const meta = {
  name: 'schema-probe-6',
  description: 'Measures which keywords at the root of a schema make the agent of the call fail',
  phases: [{ title: 'Schemas' }],
}

const describeError = (error) => 'threw ' + (error && error.name) + ': ' + (error && error.message)
const withA = (more) => ({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'], ...more })

const SCHEMA_CASES = [
  { key: 'root anyOf', schema: withA({ anyOf: [{ required: ['a'] }] }) },
  { key: 'root oneOf', schema: withA({ oneOf: [{ required: ['a'] }] }) },
  { key: 'root allOf', schema: withA({ allOf: [{ required: ['a'] }] }) },
  { key: 'root not', schema: withA({ not: { required: ['zzz'] } }) },
  { key: 'root if then else', schema: withA({ if: { required: ['a'] }, then: { required: ['a'] }, else: { required: ['a'] } }) },
  { key: 'root enum', schema: withA({ enum: [{ a: 'x' }] }) },
  { key: 'root const', schema: withA({ const: { a: 'x' } }) },
  { key: 'anyOf under a property', schema: { type: 'object', properties: { a: { anyOf: [{ type: 'string' }, { type: 'null' }] } }, required: ['a'] } },
]

const results = await parallel(SCHEMA_CASES.map((probe) => async () => {
  try {
    const value = await agent('This is a measurement of the StructuredOutput tool. Call StructuredOutput with exactly the JSON input {"a":"x"} and do nothing else.', { label: 'schema:' + probe.key, phase: 'Schemas', schema: probe.schema, effort: 'low' })
    return { key: probe.key, outcome: 'started, returned ' + JSON.stringify(value) }
  } catch (error) {
    return { key: probe.key, outcome: describeError(error) }
  }
}))

return { schemas: results }
