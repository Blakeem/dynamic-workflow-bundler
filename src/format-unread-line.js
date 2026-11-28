import { formatHiddenCharacters } from './format-hidden-characters.js';

/**
 * @param {string} script The script, as the result of the command names it.
 * @param {import('./list-unread-scenarios.js').UnreadScenario} unreadScenario
 * @returns {string} `<script> <scenario>: not read, since <reason>.`
 */
export function formatUnreadLine(script, { scenario, reason }) {
  return `${script} ${formatHiddenCharacters(scenario)}: not read, since ${reason}.`;
}
