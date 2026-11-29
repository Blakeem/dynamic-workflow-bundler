export const meta = { name: 'c-globals', description: 'Reads and writes the global object. Calls no agent.' }
const seen = { parentMark: typeof globalThis.parentMark, budgetKeys: Object.keys(budget).join(','), budgetTotal: String(budget.total), spent: typeof budget.spent(), agent: typeof agent, parallel: typeof parallel, workflow: typeof workflow, logReturn: String(log('child log line')), phaseReturn: String(phase('Child phase')), ownNames: Object.getOwnPropertyNames(globalThis).length }
globalThis.childMark = 1
return seen
