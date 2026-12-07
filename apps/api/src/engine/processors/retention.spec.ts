import { expired, isoWeek } from './retention.js';

const at = (iso: string) => new Date(iso);

describe('retention', () => {
  it('numbers ISO weeks like the standard', () => {
    expect(isoWeek(at('2026-01-01T12:00:00Z'))).toBe('2026-W01'); // a Thursday
    expect(isoWeek(at('2027-01-01T12:00:00Z'))).toBe('2026-W53'); // a Friday, in 2026's last week
    expect(isoWeek(at('2024-12-30T00:00:00Z'))).toBe('2025-W01'); // a Monday
    expect(isoWeek(at('2026-12-06T23:59:59Z'))).toBe('2026-W49'); // a Sunday
    expect(isoWeek(at('2026-12-07T00:00:00Z'))).toBe('2026-W50'); // the next Monday
  });

  it('keeps the newest of each of the last days, weeks and months', () => {
    // A backup every day at 02:00 for 90 days, up to Tuesday 2026-12-08, plus a second one on the last day.
    const backups = Array.from({ length: 90 }, (_, i) => ({
      id: `d${i}`,
      createdAt: new Date(Date.UTC(2026, 11, 8, 2) - i * 86_400_000),
    }));
    backups.push({ id: 'extra', createdAt: at('2026-12-08T14:00:00Z') });
    const gone = new Set(
      expired(backups, { keepDaily: 7, keepWeekly: 4, keepMonthly: 3 }),
    );
    const kept = backups
      .filter((b) => !gone.has(b.id))
      .map((b) => b.createdAt.toISOString().slice(0, 13));
    expect(kept.sort()).toEqual(
      [
        '2026-12-08T14', // today's newest (the 02:00 one goes)
        '2026-12-07T02',
        '2026-12-06T02',
        '2026-12-05T02',
        '2026-12-04T02',
        '2026-12-03T02',
        '2026-12-02T02', // 6 more days
        // Weeks: this one and Dec 6's are already kept; then the Sundays ending the 2 before.
        '2026-11-29T02',
        '2026-11-22T02',
        // Months: December's newest is kept; then November's and October's last days.
        '2026-11-30T02',
        '2026-10-31T02',
      ].sort(),
    );
    expect(gone.has('d0')).toBe(true);
  });

  it('counts only periods that have a backup, so old backups survive a pause', () => {
    const backups = [
      { id: 'a', createdAt: at('2026-06-01T02:00:00Z') },
      { id: 'b', createdAt: at('2026-06-02T02:00:00Z') },
    ];
    expect(
      expired(backups, { keepDaily: 7, keepWeekly: 0, keepMonthly: 0 }),
    ).toEqual([]);
    expect(
      expired(backups, { keepDaily: 1, keepWeekly: 0, keepMonthly: 0 }),
    ).toEqual(['a']);
    expect(
      expired(backups, { keepDaily: 0, keepWeekly: 0, keepMonthly: 0 }),
    ).toEqual(['b', 'a']);
  });
});
