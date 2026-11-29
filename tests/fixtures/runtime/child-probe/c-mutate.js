export const meta = { name: 'c-mutate', description: 'Changes its args. Calls no agent.' }
args.added = 1
args.list.push(2)
return JSON.stringify(args)
