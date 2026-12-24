// The engine's job names and payloads: a contract (engine writes it, api reads
// it). The api enqueues these on the `engine` queue. Payloads carry ids, never
// secrets: processors load what they need from the database when they run.
// A job with a runId is carried out as the job its run's records name, with
// their ids (processors/run-job.ts): a new kind of run needs its line there.

/** Bootstrap a server with the server_bootstrap playbook. */
export const SERVER_BOOTSTRAP = 'server.bootstrap';

export interface ServerBootstrapJob {
  serverId: string;
  /** The queued Run that records this bootstrap. */
  runId: string;
}

/**
 * Create a server's machine at its provider (M23), then queue its bootstrap:
 * the firewall and the machine (each provider id recorded the moment its
 * create call answers), the wait until it runs with a public IPv4, recorded
 * as the server's host, and the wait until SSH answers with the host key
 * Zillsh made. Each step goes on from what is recorded, so running it again
 * after a failure never creates a second machine or firewall. The token and
 * the #cloud-config never leave the job: the payload holds ids only.
 */
export const SERVER_CREATE = 'server.create';

export interface ServerCreateJob {
  serverId: string;
  /** The queued Run (`server_create`) that records the steps. */
  runId: string;
}

/**
 * Check the cluster Zillsh runs in (decision 0017, point 9): its rights, the
 * namespace, CloudNativePG and Postgres, the shared storage, the Ingress and
 * the runtime image, each a step of the run's log. It goes on after a failure,
 * so one run names everything missing, and deletes what it made in the
 * cluster. The server becomes `ready` or `failed`.
 */
export const CLUSTER_CHECK = 'cluster.check';

export interface ClusterCheckJob {
  serverId: string;
  /** The queued Run (`cluster_check`) that records the checks. */
  runId: string;
}

/**
 * Run an update of an instance with the instance_deploy playbook: bring it to
 * its attached repositories, with the database mode and upgrade the update
 * holds (M12). Replaces T-019's instance.deploy. Database `restore` (decision
 * 0015) puts the update's backup in place, read from its storage.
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

/**
 * Stop an instance with the instance_stop playbook (T-089): its Odoo stopped
 * and its unit disabled, so a reboot doesn't start it, and its site answering
 * Zillsh's 503 page. The instance becomes `stopped` when the run succeeds.
 */
export const INSTANCE_STOP = 'instance.stop';

/**
 * Start a stopped instance with the instance_start playbook (T-089): its site
 * serves Odoo again, its unit is enabled and started. The status follows
 * statusAfter in modules/instances/stopped.ts.
 */
export const INSTANCE_START = 'instance.start';

export interface InstanceStopStartJob {
  instanceId: string;
  /** The queued Run that records it, also the instance's restartRunId. */
  runId: string;
}

/**
 * Apply an instance's domains with the instance_domains playbook (T-084): its
 * Nginx site, a certificate for each domain without one, the renewals asked
 * for, and the certificates of removed domains deleted. Never restarts Odoo.
 * Each domain's certificate is recorded from the result.
 */
export const INSTANCE_DOMAINS = 'instance.domains';

export interface InstanceDomainsJob {
  instanceId: string;
  /** The queued Run that records it, also the instance's domainsRunId. */
  runId: string;
  /** The domains whose certificate to renew now, by id: Renew certificate. */
  renew: string[];
}

/**
 * Scheduled daily: read the expiry of every issued certificate over TLS, and
 * raise certificate_expiring when renewal is failing (T-084). No payload.
 */
export const CERTIFICATES_PROBE = 'certificates.probe';

/**
 * Remove an instance with the instance_remove playbook, then delete it with
 * its repositories and updates. The removal's choices (T-089) are left out
 * when off.
 */
export const INSTANCE_REMOVE = 'instance.remove';

export interface InstanceRemoveJob {
  instanceId: string;
  runId: string;
  /** Keep the database, renamed and handed to postgres (zill_keep_database). */
  keepDatabase?: boolean;
  /** Keep the filestore, moved under /opt/zill/removed (zill_keep_filestore). */
  keepFilestore?: boolean;
  /**
   * A queued backup of the instance, with its own run and no job: this job
   * takes it first, and stops without removing anything if it fails.
   */
  finalBackupId?: string;
  /** With finalBackupId: the status the instance goes back to when that backup fails. */
  statusBefore?: 'running' | 'stopped' | 'failed';
  /** After a successful removal, delete the instance's backups from their storages, and their records. */
  deleteBackups?: boolean;
}

/**
 * Back up an instance's database, and its filestore unless the backup is
 * database only (decision 0015), to the backup's storage: the instance's, or
 * its team's default (T-093).
 */
export const INSTANCE_BACKUP = 'instance.backup';

export interface InstanceBackupJob {
  backupId: string;
  runId: string;
}

/**
 * Replace an instance's database and filestore with a backup's; its database
 * alone for a database-only backup, which keeps the instance's filestore.
 */
export const INSTANCE_RESTORE = 'instance.restore';

export interface InstanceRestoreJob {
  backupId: string;
  instanceId: string;
  runId: string;
}

/**
 * Build Odoo's own zip of a full backup, <key>/odoo.zip beside it in its
 * storage, with the backup_export playbook on the run's server (decision
 * 0015, point 5). Its size is recorded on the backup when the run succeeds;
 * a failed run records nothing.
 */
export const BACKUP_EXPORT = 'backup.export';

export interface BackupExportJob {
  backupId: string;
  /** The queued Run (`backup_export`) that records it, also the backup's exportRunId. */
  runId: string;
}

/**
 * Set up or take down a server folder storage with the backup_folder playbook
 * (T-093), on the server that holds the folder. `present` makes the storage
 * `ready` and records its path; `absent` deletes it, with its backups' records
 * when `deleteBackups`. A failed run makes it `failed`.
 */
export const BACKUP_FOLDER = 'backup.folder';

export interface BackupFolderJob {
  storageId: string;
  /** The queued Run that records it, also the storage's runId. */
  runId: string;
  state: 'present' | 'absent';
  /** With absent: delete the folder's backups too (zill_delete_backups). */
  deleteBackups?: boolean;
}

/** Hourly: queues the scheduled backups that are due (T-031). No payload. */
export const BACKUP_SCHEDULE = 'backup.schedule';

/**
 * Scheduled every minute: collect metrics from every ready server, and apply
 * the certificates in the cluster that came after their run ended (T-136). No
 * payload.
 */
export const METRICS_COLLECT = 'metrics.collect';

/** Scheduled daily: delete metrics older than 7 days, and activity older than 90. No payload. */
export const METRICS_PRUNE = 'metrics.prune';

/**
 * Scheduled daily: read each instance's database and filestore size over SSH
 * into instance_sizes, then delete readings older than 90 days (T-089). No
 * payload.
 */
export const SIZES_COLLECT = 'sizes.collect';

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
