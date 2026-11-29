export const meta = { name: 'c2-throws', description: 'Throws the value that args.kind names. Calls no agent.' }
class ChildError extends Error { constructor(message) { super(message); this.name = 'ChildError'; this.code = 'E_CHILD' } }
if (args.kind === 'custom') throw new ChildError('custom boom')
if (args.kind === 'object') throw { a: 1, message: 'object message', name: 'ObjectName' }
if (args.kind === 'plain object') throw { a: 1 }
if (args.kind === 'null') throw null
if (args.kind === 'number') throw 5
if (args.kind === 'cause') throw new RangeError('with cause', { cause: new Error('inner') })
if (args.kind === 'rejects') await Promise.reject(new SyntaxError('rejected inside'))
if (args.kind === 'nested call') { await workflow(5); return 'no throw' }
return 'no throw'
