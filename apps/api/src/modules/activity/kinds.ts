// What the Activity log records, and what the live stream carries.
// The stream's format is docs/api/events.md (api writes it, web reads it).
import type { ActivityDto } from './dto.js';

export const ACTIVITY_KINDS = [
  'update.queued',
  'update.started',
  'update.succeeded',
  'update.failed',
  'update.skipped',
  'instance.created',
  'instance.production_changed',
  'instance.restarted',
  'instance.restart_failed',
  'instance.stopped',
  'instance.stop_failed',
  'instance.started',
  'instance.start_failed',
  'instance.logged_in',
  'instance.removal_queued',
  'instance.removed',
  'instance.removal_failed',
  'repository.attached',
  'repository.detached',
  'submodule_key.added',
  'submodule_key.deleted',
  'settings.queued',
  'settings.applied',
  'settings.failed',
  'domains.queued',
  'domains.applied',
  'domains.failed',
  'backup.queued',
  'backup.succeeded',
  'backup.failed',
  'restore.queued',
  'restore.succeeded',
  'restore.failed',
  'server.edited',
  'server.create_queued',
  'server.create_failed',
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

/**
 * The outcomes the dashboard announces with a toast. Queued kinds and the
 * echoes of a click (attached, detached, production changed) never toast. A
 * successful update that created the database is recorded as instance.created.
 * A push skipped on a stopped instance (update.skipped) is only recorded.
 */
export const TOAST_KINDS: ActivityKind[] = [
  'update.succeeded',
  'update.failed',
  'instance.created',
  'instance.restarted',
  'instance.restart_failed',
  'instance.stopped',
  'instance.stop_failed',
  'instance.started',
  'instance.start_failed',
  'settings.applied',
  'settings.failed',
  'domains.applied',
  'domains.failed',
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
  'update',
  'repository',
  'settings',
  'domains',
  'server',
  'backup',
  'backup_storage',
  'notification',
  'member',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface Change {
  kind: ChangeKind;
  /** For `domains`: the instance whose domains changed. */
  id: string;
  /** For `update`, `repository` and `settings`: the instance it belongs to. */
  instanceId?: string;
}

/** What crosses Redis to every open stream of a team. */
export type LiveEvent =
  { type: 'activity'; activity: ActivityDto } | ({ type: 'changed' } & Change);

/** The groups a kind belongs to, the part before its dot: `update`, `backup`, `server`… */
export const ACTIVITY_GROUPS = [
  ...new Set(ACTIVITY_KINDS.map((kind) => kind.split('.')[0])),
];
