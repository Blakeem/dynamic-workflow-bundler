export const meta = { name: 'c2-returns', description: 'Returns the value that args.kind names. Calls no agent.' }
if (args.kind === 'function') return () => 1
if (args.kind === 'symbol') return Symbol('s')
if (args.kind === 'bigint') return 5n
if (args.kind === 'circular') { const loop = {}; loop.self = loop; return loop }
if (args.kind === 'map') return new Map([[1, 2]])
if (args.kind === 'nan') return NaN
if (args.kind === 'promise') return Promise.resolve({ inner: 5 })
if (args.kind === 'string') return 'text'
if (args.kind === 'null') return null
if (args.kind === 'array') return [1, undefined, () => 1]
if (args.kind === 'toJSON') return { toJSON() { return 'from toJSON' }, kept: 1 }
if (args.kind === 'class') { class Box { constructor() { this.x = 1 } get y() { return 2 } } return new Box() }
return undefined
