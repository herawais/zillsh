// The engine's job names and payloads: a contract (engine writes it, api reads
// it). The api enqueues these on the `engine` queue. Payloads carry ids, never
// secrets: processors load what they need from the database when they run.

/** Bootstrap a server with the server_bootstrap playbook. */
export const SERVER_BOOTSTRAP = 'server.bootstrap';

export interface ServerBootstrapJob {
  serverId: string;
  /** The queued Run that records this bootstrap. */
  runId: string;
}

/**
 * Run an update of an instance with the instance_deploy playbook: bring it to
 * its attached repositories, with the database mode and upgrade the update
 * holds (M12). Replaces T-019's instance.deploy.
 */
export const INSTANCE_UPDATE = 'instance.update';

export interface InstanceUpdateJob {
  updateId: string;
  /** The queued Run that records this update. */
  runId: string;
}

/**
 * Apply a pending version of an instance's odoo.conf or requirements.txt with
 * the instance_configure playbook, which restarts Odoo (T-068). The version
 * becomes applied or failed with its run.
 */
export const INSTANCE_CONFIGURE = 'instance.configure';

export interface InstanceConfigureJob {
  /** The pending settings version. Its text stays in the database. */
  versionId: string;
  /** The queued Run that records it. */
  runId: string;
}

/**
 * Restart an instance's Odoo with its current settings: instance_configure
 * with both files as applied, which changes nothing and restarts (T-071).
 */
export const INSTANCE_RESTART = 'instance.restart';

export interface InstanceRestartJob {
  instanceId: string;
  /** The queued Run that records it, also the instance's restartRunId. */
  runId: string;
}

/** Remove an instance with the instance_remove playbook, then delete it with its repositories and updates. */
export const INSTANCE_REMOVE = 'instance.remove';

export interface InstanceRemoveJob {
  instanceId: string;
  runId: string;
}

/** Back up an instance's database and filestore to the team's storage. */
export const INSTANCE_BACKUP = 'instance.backup';

export interface InstanceBackupJob {
  backupId: string;
  runId: string;
}

/** Replace an instance's database and filestore with a backup's. */
export const INSTANCE_RESTORE = 'instance.restore';

export interface InstanceRestoreJob {
  backupId: string;
  instanceId: string;
  runId: string;
}

/** Hourly: queues the scheduled backups that are due (T-031). No payload. */
export const BACKUP_SCHEDULE = 'backup.schedule';

/** Scheduled every minute: collect metrics from every ready server. No payload. */
export const METRICS_COLLECT = 'metrics.collect';

/** Scheduled daily: delete metrics older than 7 days, and activity older than 90. No payload. */
export const METRICS_PRUNE = 'metrics.prune';

/**
 * Send one notification to one of its team's destinations (M14). The api
 * queues one per matching destination, with 3 attempts; the last failure is
 * recorded on the destination. A deleted destination makes it a no-op.
 */
export const NOTIFICATION_DELIVER = 'notification.deliver';

export interface NotificationDeliverJob {
  notificationId: string;
  destinationId: string;
}
