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

/** Deploy a build as its branch's instance with the instance_deploy playbook. */
export const INSTANCE_DEPLOY = 'instance.deploy';

export interface InstanceDeployJob {
  buildId: string;
  /** The queued Run that records this deploy. */
  runId: string;
}

/** Remove an instance with the instance_remove playbook, then delete it and its branch. */
export const INSTANCE_REMOVE = 'instance.remove';

export interface InstanceRemoveJob {
  instanceId: string;
  runId: string;
}

/**
 * Apply an instance's pending settings with the instance_configure playbook
 * (T-061). They become its applied settings only if the run succeeds.
 */
export const INSTANCE_CONFIGURE = 'instance.configure';

export interface InstanceConfigureJob {
  instanceId: string;
  /** The queued Run that records this change: the instance's settings run. */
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

/** Send one notification to the team's webhook. Retried three times. */
export const NOTIFICATION_DELIVER = 'notification.deliver';

export interface NotificationDeliverJob {
  notificationId: string;
}
