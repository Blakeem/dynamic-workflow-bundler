export const meta = { name: 'docs', description: 'Gathers the docs of a topic with a child workflow and counts their pages.' }
const docs = await workflow('gather-docs', { topic: args.topic })
return { pages: docs.pages.length }
