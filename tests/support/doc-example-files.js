export const SIMULATE_DOC = new URL('../../docs/simulate.md', import.meta.url);
export const SIMULATE_DOC_FILES = ['.claude/workflows/review.js', 'workflows/review/scenarios.js', '.claude/workflows/docs.js', 'workflows/docs/scenarios.js'];
export const DOC_FILE_PATTERN = /^`(?<path>[^`\n]+)`:\n\n```js\n(?<code>[^]*?)```$/gm;
