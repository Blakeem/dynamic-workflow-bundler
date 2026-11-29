export const meta = { name: 'c3-args', description: 'Describes its args. Calls no agent.' }
const describe = (value) => value === undefined ? '<undefined>' : value === null ? 'null' : typeof value === 'object' ? Object.prototype.toString.call(value) + ' {' + Object.keys(value).map((key) => key + ': ' + describe(value[key])).join(', ') + '}' : typeof value === 'bigint' ? '<bigint ' + String(value) + '>' : typeof value === 'symbol' ? '<symbol>' : typeof value + ' ' + String(value)
return describe(args)
