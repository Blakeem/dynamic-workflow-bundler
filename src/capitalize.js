/**
 * @param {string} text
 * @returns {string} The text with its first character in upper case, for a source that starts a message.
 */
export function capitalize(text) {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}
