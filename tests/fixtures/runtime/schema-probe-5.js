export const meta = {
  name: 'schema-probe-5',
  description: 'Measures what agent() does with a schema whose $ref leads back to itself with no key between',
  phases: [{ title: 'Schemas' }],
}

const describeError = (error) => 'threw ' + (error && error.name) + ': ' + (error && error.message)

const SCHEMA_CASES = [
  { key: 'self ref under properties', input: '{"a":"x"}', schema: { type: 'object', properties: { a: { $ref: '#/properties/a' } }, required: ['a'] } },
  { key: 'definitions loop under properties', input: '{"a":"x"}', schema: { type: 'object', definitions: { x: { $ref: '#/definitions/y' }, y: { $ref: '#/definitions/x' } }, properties: { a: { $ref: '#/definitions/x' } }, required: ['a'] } },
  { key: 'root anyOf ref to root', input: '{}', schema: { type: 'object', anyOf: [{ $ref: '#' }] } },
  { key: 'control', input: '{"a":"x"}', schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } },
]

const results = await parallel(SCHEMA_CASES.map((probe) => async () => {
  try {
    const value = await agent('This is a measurement of the StructuredOutput tool. Call StructuredOutput with exactly the JSON input ' + probe.input + ' and do nothing else. If the tool answers with an error, call it again with exactly the same input, and change nothing.', { label: 'schema:' + probe.key, phase: 'Schemas', schema: probe.schema, effort: 'low' })
    return { key: probe.key, outcome: 'started, returned ' + JSON.stringify(value) }
  } catch (error) {
    return { key: probe.key, outcome: describeError(error) }
  }
}))

return { schemas: results }
