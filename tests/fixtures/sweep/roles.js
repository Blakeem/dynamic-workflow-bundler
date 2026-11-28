export const meta = { name: 'roles', description: 'A script with one role for each result of the sweep.' };
// @dead-agent-end no plan
const plan = await agent('Plan.', { label: 'plan' });
if (plan === null) throw new Error('no plan');
// @dead-agent-log review died
// @dead-agent-end halted
const review = await agent('Review.', { label: 'review' });
if (review === null) log('review died');
await agent('Fix.', { label: 'fix' });
// @dead-agent-log check died
await agent('Check.', { label: 'check' });
await agent('Notify.', { label: 'notify' });
// @dead-agent-end recovered
const draft = await agent('Draft.', { label: 'draft' });
// @unreached only a dead drafter leads to it
if (draft === null) await agent('Recover.', { label: 'recover' });
const mode = 'fast'; // @dead-agent-end fast
// @dead-agent-end
await agent('Ship.', { label: `ship:${mode}` });
return { status: 'done' };
