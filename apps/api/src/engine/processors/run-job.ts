import type { DataSource } from 'typeorm';
import {
  BACKUP_EXPORT,
  BACKUP_FOLDER,
  CLUSTER_CHECK,
  INSTANCE_BACKUP,
  INSTANCE_CONFIGURE,
  INSTANCE_DOMAINS,
  INSTANCE_REMOVE,
  INSTANCE_RESTART,
  INSTANCE_RESTORE,
  INSTANCE_START,
  INSTANCE_STOP,
  INSTANCE_UPDATE,
  SERVER_BOOTSTRAP,
  SERVER_CREATE,
} from '../jobs.js';

export interface RunJob {
  name: string;
  data: Record<string, string>;
}

/**
 * The job a run is for, as Zillsh's own records name it: the run's kind, and
 * what was stored with the run when it was queued. The queue says when a run
 * starts; this says what it does, so a job can only start the work its run
 * was recorded for. Undefined when nothing names the run any more, or its
 * kind has no job. A new kind of run needs its line here.
 */
export async function jobOfRun(
  dataSource: DataSource,
  runId: string,
): Promise<RunJob | undefined> {
  const [r] = (await dataSource.query(
    `SELECT r.playbook, r.server_id,
       (SELECT u.id FROM updates u WHERE u.run_id = r.id LIMIT 1) AS update_id,
       (SELECT v.id FROM settings_versions v WHERE v.run_id = r.id LIMIT 1) AS version_id,
       (SELECT b.id FROM backups b WHERE b.run_id = r.id LIMIT 1) AS backup_id,
       (SELECT b.id FROM backups b WHERE b.export_run_id = r.id LIMIT 1) AS export_id,
       (SELECT t.instance_id FROM restores t WHERE t.run_id = r.id LIMIT 1) AS restore_instance_id,
       (SELECT t.backup_id FROM restores t WHERE t.run_id = r.id LIMIT 1) AS restore_backup_id,
       (SELECT i.id FROM instances i WHERE i.restart_run_id = r.id LIMIT 1) AS restart_id,
       (SELECT i.id FROM instances i WHERE i.domains_run_id = r.id LIMIT 1) AS domains_id,
       (SELECT i.id FROM instances i WHERE i.removal_run_id = r.id LIMIT 1) AS removal_id,
       (SELECT s.id FROM backup_storages s WHERE s.run_id = r.id LIMIT 1) AS storage_id,
       (SELECT s.status FROM backup_storages s WHERE s.run_id = r.id LIMIT 1) AS storage_status
     FROM runs r WHERE r.id = $1`,
    [runId],
  )) as Record<string, string | null>[];
  if (!r) return undefined;
  /** The job, when the records name everything it needs. */
  const job = (
    name: string,
    data: Record<string, string | null>,
  ): RunJob | undefined =>
    Object.values(data).every((value) => value !== null)
      ? { name, data: data as Record<string, string> }
      : undefined;
  switch (r.playbook) {
    case 'server_bootstrap':
      return job(SERVER_BOOTSTRAP, { serverId: r.server_id });
    case 'server_create':
      return job(SERVER_CREATE, { serverId: r.server_id });
    case 'cluster_check':
      return job(CLUSTER_CHECK, { serverId: r.server_id });
    case 'instance_deploy':
      return job(INSTANCE_UPDATE, { updateId: r.update_id });
    case 'instance_configure':
      // A settings version's run, or a restart's.
      return (
        job(INSTANCE_CONFIGURE, { versionId: r.version_id }) ??
        job(INSTANCE_RESTART, { instanceId: r.restart_id })
      );
    case 'instance_stop':
      return job(INSTANCE_STOP, { instanceId: r.restart_id });
    case 'instance_start':
      return job(INSTANCE_START, { instanceId: r.restart_id });
    case 'instance_domains':
      return job(INSTANCE_DOMAINS, { instanceId: r.domains_id });
    case 'instance_remove':
      return job(INSTANCE_REMOVE, { instanceId: r.removal_id });
    case 'instance_backup':
      return job(INSTANCE_BACKUP, { backupId: r.backup_id });
    case 'instance_restore':
      return job(INSTANCE_RESTORE, {
        instanceId: r.restore_instance_id,
        backupId: r.restore_backup_id,
      });
    case 'backup_export':
      return job(BACKUP_EXPORT, { backupId: r.export_id });
    case 'backup_folder':
      return job(BACKUP_FOLDER, {
        storageId: r.storage_id,
        // A storage being removed has its folder taken down; any other, set up.
        state: r.storage_status === 'removing' ? 'absent' : 'present',
      });
    default:
      return undefined;
  }
}
