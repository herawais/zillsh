// Which scheduled backups a retention policy keeps (open decision 10): the
// newest backup of each of the last N days, N ISO weeks and N months that have
// a backup, in UTC. Counting only periods that have a backup means a server
// that stopped backing up never loses its last good backups to the calendar.

export interface Policy {
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const month = (d: Date) => d.toISOString().slice(0, 7);

/** ISO 8601 week, like 2026-W49: weeks start on Monday, week 1 holds the year's first Thursday. */
export function isoWeek(d: Date): string {
  const t = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
  t.setUTCDate(t.getUTCDate() + 3 - ((t.getUTCDay() + 6) % 7)); // the Thursday of this week
  const year = t.getUTCFullYear();
  // Week 1's Thursday falls on 1 to 7 January, week 2's on 8 to 14, and so on.
  const week =
    Math.floor((t.getTime() - Date.UTC(year, 0, 1)) / 604_800_000) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** The ids to delete: every backup no period keeps. */
export function expired<T extends { id: string; createdAt: Date }>(
  backups: T[],
  policy: Policy,
): string[] {
  const newestFirst = [...backups].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );
  const keep = new Set<string>();
  for (const [count, period] of [
    [policy.keepDaily, day],
    [policy.keepWeekly, isoWeek],
    [policy.keepMonthly, month],
  ] as const) {
    const seen = new Set<string>();
    for (const b of newestFirst) {
      if (seen.size >= count) break;
      const key = period(b.createdAt);
      if (seen.has(key)) continue;
      seen.add(key);
      keep.add(b.id); // newest first, so the first of a period is its newest
    }
  }
  return newestFirst.filter((b) => !keep.has(b.id)).map((b) => b.id);
}
