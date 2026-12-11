import {
  BELL_CHOICES,
  EVENT_CHOICES,
  inBell,
  matches,
  QUIET_KINDS,
  SERVER_PROBLEMS,
} from './events.js';

const destination = (events: string[], productionOnly = false) => ({
  events,
  productionOnly,
});

describe('notification kinds', () => {
  it('offers the nine kinds and server problems, and keeps successes out of the bell', () => {
    expect([...EVENT_CHOICES].sort()).toEqual(
      [
        'update_failed',
        'update_succeeded',
        'backup_failed',
        'backup_succeeded',
        'restore_failed',
        'restore_succeeded',
        'removal_failed',
        'bootstrap_failed',
        'server_ready',
        'server_problems',
      ].sort(),
    );
    expect([...QUIET_KINDS].sort()).toEqual([
      'backup_succeeded',
      'restore_succeeded',
      'server_ready',
      'update_succeeded',
    ]);
    expect([...BELL_CHOICES].sort()).toEqual([
      'backup_failed',
      'bootstrap_failed',
      'removal_failed',
      'restore_failed',
      'server_problems',
      'update_failed',
    ]);
    // Old rows keep their kind, and stay in the bell.
    for (const kind of ['run_failed', ...SERVER_PROBLEMS, 'update_failed'])
      expect(inBell(kind), kind).toBe(true);
    expect(inBell('update_succeeded')).toBe(false);
  });

  it('matches the kinds a destination ticked', () => {
    const d = destination(['update_failed', 'backup_succeeded']);
    expect(matches(d, 'update_failed', false)).toBe(true);
    expect(matches(d, 'backup_succeeded', false)).toBe(true);
    expect(matches(d, 'update_succeeded', false)).toBe(false);
    expect(matches(d, 'server_unreachable', false)).toBe(false);
    // Past notifications' kind is never a choice.
    expect(matches(destination([...EVENT_CHOICES]), 'run_failed', true)).toBe(
      false,
    );
  });

  it('sends all six server problems and recoveries to `server_problems`, and nothing else', () => {
    const d = destination(['server_problems']);
    for (const kind of SERVER_PROBLEMS)
      expect(matches(d, kind, false), kind).toBe(true);
    expect(matches(d, 'bootstrap_failed', false)).toBe(false);
    expect(matches(d, 'server_ready', false)).toBe(false);
  });

  it('with the Production switch, takes instance events only about Production instances, and every server event', () => {
    const d = destination([...EVENT_CHOICES], true);
    for (const kind of [
      'update_failed',
      'update_succeeded',
      'backup_failed',
      'backup_succeeded',
      'restore_failed',
      'restore_succeeded',
      'removal_failed',
    ]) {
      expect(matches(d, kind, true), kind).toBe(true);
      expect(matches(d, kind, false), kind).toBe(false);
    }
    for (const kind of ['bootstrap_failed', 'server_ready', ...SERVER_PROBLEMS])
      expect(matches(d, kind, false), kind).toBe(true);
    // Off, Production makes no difference.
    expect(
      matches(destination(['update_failed']), 'update_failed', false),
    ).toBe(true);
  });
});
