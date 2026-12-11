// The kinds of notification, and which destinations take them (M14 spec,
// "Events"). Pure: no database, so matching is unit-tested on its own.

/** What a kind is about. Server events always pass a destination's Production switch. */
type About = 'instance' | 'server';

/** The kinds a destination ticks one by one, with their place in the events table. */
export const KINDS = {
  update_failed: { about: 'instance', bell: true },
  update_succeeded: { about: 'instance', bell: false },
  backup_failed: { about: 'instance', bell: true },
  backup_succeeded: { about: 'instance', bell: false },
  restore_failed: { about: 'instance', bell: true },
  restore_succeeded: { about: 'instance', bell: false },
  removal_failed: { about: 'instance', bell: true },
  bootstrap_failed: { about: 'server', bell: true },
  server_ready: { about: 'server', bell: false },
} as const satisfies Record<string, { about: About; bell: boolean }>;

export type ChosenKind = keyof typeof KINDS;

/** The three server problems and their recoveries: one choice, `server_problems`, on a destination. */
export const SERVER_PROBLEMS = [
  'server_unreachable',
  'unreachable_resolved',
  'disk_high',
  'disk_resolved',
  'memory_high',
  'memory_resolved',
] as const;

/** What a destination may choose: the nine kinds, plus `server_problems`. */
export const EVENT_CHOICES = [
  ...(Object.keys(KINDS) as ChosenKind[]),
  'server_problems',
] as const;

export type EventChoice = (typeof EVENT_CHOICES)[number];

/** The success kinds: they reach destinations, never the bell or its unread count. */
export const QUIET_KINDS: string[] = Object.entries(KINDS)
  .filter(([, kind]) => !kind.bell)
  .map(([name]) => name);

/** Every choice that is in the bell: what the team webhook received before M14. */
export const BELL_CHOICES: EventChoice[] = [
  ...(Object.entries(KINDS)
    .filter(([, kind]) => kind.bell)
    .map(([name]) => name) as ChosenKind[]),
  'server_problems',
];

export const inBell = (kind: string) => !QUIET_KINDS.includes(kind);

const isServerProblem = (kind: string) =>
  (SERVER_PROBLEMS as readonly string[]).includes(kind);

const aboutServer = (kind: string) =>
  isServerProblem(kind) ||
  (kind in KINDS && KINDS[kind as ChosenKind].about === 'server');

/**
 * Whether a destination takes an event. `production` is whether the event's
 * instance had Production on when it was raised (false when it has none).
 */
export function matches(
  destination: { events: readonly string[]; productionOnly: boolean },
  kind: string,
  production: boolean,
): boolean {
  const chosen =
    destination.events.includes(kind) ||
    (isServerProblem(kind) && destination.events.includes('server_problems'));
  if (!chosen) return false;
  return !destination.productionOnly || aboutServer(kind) || production;
}
