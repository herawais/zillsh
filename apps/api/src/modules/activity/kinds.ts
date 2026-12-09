// What the Activity log records, and what the live stream carries.
// The stream's format is docs/api/events.md (api writes it, web reads it).
import type { ActivityDto } from './dto.js';

export const ACTIVITY_KINDS = [
  'build.queued',
  'build.started',
  'build.succeeded',
  'build.failed',
  'instance.removal_queued',
  'instance.removed',
  'instance.removal_failed',
  'stage.changed',
  'settings.queued',
  'settings.applied',
  'settings.failed',
  'backup.queued',
  'backup.succeeded',
  'backup.failed',
  'restore.queued',
  'restore.succeeded',
  'restore.failed',
  'server.bootstrap_queued',
  'server.bootstrap_succeeded',
  'server.bootstrap_failed',
  'server.unreachable',
  'server.recovered',
  'alert.raised',
  'alert.resolved',
  'member.joined',
  'member.removed',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** The outcomes the dashboard announces with a toast. Queued and changed never toast. */
export const TOAST_KINDS: ActivityKind[] = [
  'build.succeeded',
  'build.failed',
  'settings.applied',
  'settings.failed',
  'backup.succeeded',
  'backup.failed',
  'restore.succeeded',
  'restore.failed',
  'alert.raised',
  'server.unreachable',
];

/** What a `changed` event says changed. Not history: never stored or replayed. */
export const CHANGE_KINDS = [
  'instance',
  'build',
  'server',
  'backup',
  'notification',
  'member',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface Change {
  kind: ChangeKind;
  id: string;
  projectId?: string;
}

/** What crosses Redis to every open stream of a team. */
export type LiveEvent =
  { type: 'activity'; activity: ActivityDto } | ({ type: 'changed' } & Change);

/** The groups a kind belongs to, the part before its dot: `build`, `backup`, `server`… */
export const ACTIVITY_GROUPS = [
  ...new Set(ACTIVITY_KINDS.map((kind) => kind.split('.')[0])),
];
