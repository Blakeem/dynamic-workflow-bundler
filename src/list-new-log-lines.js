/**
 * @param {string[]} ownLogs The logs of a scenario's own simulation.
 * @param {string[]} sweepLogs The logs of its sweep simulation.
 * @returns {string[]} The lines of `sweepLogs`, in order, that are left when each line of `ownLogs` removes one equal
 *   line, so a line that `ownLogs` holds once and `sweepLogs` twice is new once.
 */
export function listNewLogLines(ownLogs, sweepLogs) {
  const unmatchedCounts = new Map();

  for (const line of ownLogs) unmatchedCounts.set(line, (unmatchedCounts.get(line) ?? 0) + 1);
  return sweepLogs.filter((line) => {
    const unmatchedCount = unmatchedCounts.get(line) ?? 0;

    if (unmatchedCount === 0) return true;
    unmatchedCounts.set(line, unmatchedCount - 1);
    return false;
  });
}
