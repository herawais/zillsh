import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, In } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import {
  backupNoun,
  BackupsService,
} from '../../modules/backups/backups.service.js';
import {
  Backup,
  type BackupStatus,
  BackupStorage,
} from '../../modules/backups/entities.js';
import { BackupStores, LOOPBACK } from '../../modules/backups/stores.js';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { Instance } from '../../modules/instances/entities.js';
import { instanceLink } from '../../modules/instances/views.js';
import { Server } from '../../modules/servers/entities.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import {
  BACKUP_SCHEDULE,
  type BackupExportJob,
  type InstanceBackupJob,
  type InstanceRestoreJob,
} from '../jobs.js';
import { PlaybookRuns } from './playbook-runs.js';
import { expired } from './retention.js';

const DAY_MS = 24 * 60 * 60_000;
const bytes = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value)
    ? String(value)
    : null;

type Outcome = 'succeeded' | 'failed';

/** rclone's words when SFTP gets no connection: not a wrong key, login or folder. */
const NO_CONNECTION =
  /Could not (?:reach|read) SFTP storage .*(?:connection refused|connection reset|timeout|timed out|no route to host|network is unreachable|no such host)/i;

/**
 * A run in the cluster failed because it didn't reach a server's backup
 * folder: its log says what to open. Nothing is added to other failures.
 */
export async function clusterFolderHint(
  dataSource: DataSource,
  runId: string,
  storage: BackupStorage,
  cluster: Server,
): Promise<void> {
  if (cluster.kind !== 'cluster' || !storage.serverId) return;
  const folder = await dataSource.manager.findOneBy(Server, {
    id: storage.serverId,
  });
  const [run] = (await dataSource.query('SELECT log FROM runs WHERE id = $1', [
    runId,
  ])) as { log: string }[];
  if (!folder || !NO_CONNECTION.test(run?.log ?? '')) return;
  await dataSource.query('UPDATE runs SET log = log || $2 WHERE id = $1', [
    runId,
    `Zillsh: ${cluster.name} can't reach the backup folder on server ${folder.name}, over SFTP at ${folder.host} port ${folder.port}. ` +
      `In ${folder.name}'s firewall, allow the cluster's nodes to connect to that port, then try again.\n`,
  ]);
}

/**
 * instance.backup: copies an instance's database and filestore to the
 * backup's storage, which backUp chose: the instance's, else its team's
 * default (T-093).
 */
@Injectable()
export class InstanceBackup {
  private readonly logger = new Logger(InstanceBackup.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly stores: BackupStores,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
  ) {}

  async run({ backupId, runId }: InstanceBackupJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const backup = await db.findOne(Backup, {
      where: { id: backupId },
      relations: { storage: true },
    });
    const instance = backup?.instanceId
      ? await db.findOneBy(Instance, { id: backup.instanceId })
      : null;
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    if (!backup || !instance || !server) {
      await this.runs.finish(runId, { ok: false, unreachable: false });
      if (backup) await this.setStatus(backup, 'failed');
      // Without its instance there is nothing to name: its removal tells the story.
      if (backup && instance)
        await this.record(backup, instance, 'failed', claimed.actorId);
      return;
    }
    const { storage } = backup;

    await this.setStatus(backup, 'running');
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_backup',
      async () => ({
        zill_instance_id: instance.id,
        zill_backup_key: backup.key,
        zill_backup_filestore: backup.filestore,
        ...(await this.stores.playbookVars(storage, server)),
      }),
    );
    if (!outcome.ok && server.kind === 'cluster')
      await clusterFolderHint(this.dataSource, runId, storage, server);
    else if (!outcome.ok && storage.kind === 'server_folder')
      await this.folderHint(runId, storage, server);
    await this.runs.finish(runId, outcome);
    if (!outcome.ok) {
      await this.setStatus(backup, 'failed');
      await this.alerts.runFailed(runId);
      // A backup that failed during its upload can leave partial objects at its key.
      await this.stores
        .deleteBackups(storage, [backup.key])
        .catch((error: Error) =>
          this.logger.error(
            `Partial backup ${backup.key} not deleted: ${error.message}`,
          ),
        );
      await this.record(backup, instance, 'failed', claimed.actorId);
      return;
    }
    await this.setStatus(backup, 'success', {
      databaseBytes: bytes(outcome.result?.database_bytes),
      filestoreBytes: bytes(outcome.result?.filestore_bytes),
    });
    await this.record(backup, instance, 'succeeded', claimed.actorId);
    // After the backup's status and sizes are recorded. Never throws.
    await this.alerts.succeeded({
      kind: 'backup_succeeded',
      instanceId: instance.id,
      backupId: backup.id,
    });
    if (backup.kind === 'scheduled')
      await this.applyRetention(instance.id, storage).catch((error: Error) =>
        // The backup itself succeeded; the next one retries the clean-up.
        this.logger.error(
          `Retention for instance ${instance.id} failed: ${error.message}`,
        ),
      );
  }

  /**
   * A backup to a server folder failed: the instance's server must reach the
   * folder's server on its SSH port, which a firewall that admits only
   * Zillsh's control plane blocks (T-092). The run's log says so after
   * rclone's own message.
   */
  private async folderHint(
    runId: string,
    storage: BackupStorage,
    from: Server,
  ): Promise<void> {
    const folder = storage.serverId
      ? await this.dataSource.manager.findOneBy(Server, {
          id: storage.serverId,
        })
      : null;
    if (!folder) return;
    await this.dataSource.query(
      'UPDATE runs SET log = log || $2 WHERE id = $1',
      [
        runId,
        `Zillsh: this backup goes over SFTP to the folder on server ${folder.name}, at ${folder.id === from.id ? LOOPBACK : folder.host} port ${folder.port}. ` +
          `Server ${from.name} must reach it there: a firewall on ${folder.name} that admits only Zillsh's control plane to its SSH port blocks these backups.\n`,
      ],
    );
  }

  private async setStatus(
    backup: Backup,
    status: BackupStatus,
    sizes: Partial<Pick<Backup, 'databaseBytes' | 'filestoreBytes'>> = {},
  ) {
    await this.dataSource.manager.update(Backup, backup.id, {
      status,
      ...sizes,
    });
    await this.activity.changed(backup.teamId, {
      kind: 'backup',
      id: backup.id,
    });
  }

  private record(
    backup: Backup,
    instance: Instance,
    outcome: Outcome,
    actorId: string | null,
  ) {
    return this.activity.record({
      teamId: backup.teamId,
      kind: `backup.${outcome}`,
      message: `${backupNoun(backup)} of ${instance.name} ${outcome}`,
      link: `${instanceLink(backup.teamId, instance.id)}/backups`,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId,
    });
  }

  /**
   * Deletes the instance's scheduled backups in the storage that its policy
   * no longer keeps: files first, then rows. Retention works within each
   * storage, on the backups it holds (decision 0011, point 6).
   */
  async applyRetention(
    instanceId: string,
    storage: BackupStorage,
  ): Promise<void> {
    const db = this.dataSource.manager;
    const scheduled = await db.find(Backup, {
      where: {
        instanceId,
        storageId: storage.id,
        kind: 'scheduled',
        status: 'success',
      },
      select: { id: true, key: true, createdAt: true },
    });
    const ids = expired(scheduled, storage);
    if (!ids.length) return;
    await this.stores.deleteBackups(
      storage,
      scheduled.filter((b) => ids.includes(b.id)).map((b) => b.key),
    );
    await db.delete(Backup, { id: In(ids) });
  }

  /**
   * Deletes every backup of an instance, for a removal that asks (T-089),
   * from each storage that holds some: files first, then rows, so a storage
   * that refuses keeps both, and says why. Returns how many went.
   */
  async deleteOf(instanceId: string, teamId: string): Promise<number> {
    const db = this.dataSource.manager;
    const backups = await db.find(Backup, {
      where: { instanceId },
      relations: { storage: true },
    });
    const byStorage = new Map<string, Backup[]>();
    for (const b of backups)
      byStorage.set(b.storageId, [...(byStorage.get(b.storageId) ?? []), b]);
    let deleted = 0;
    for (const held of byStorage.values()) {
      await this.stores.deleteBackups(
        held[0].storage,
        held.map((b) => b.key),
      );
      await db.delete(Backup, { id: In(held.map((b) => b.id)) });
      for (const { id } of held)
        await this.activity.changed(teamId, { kind: 'backup', id });
      deleted += held.length;
    }
    return deleted;
  }
}

/** instance.restore: replaces an instance's database and filestore with a backup's, read from the backup's own storage. */
@Injectable()
export class InstanceRestore {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly stores: BackupStores,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
  ) {}

  async run({
    backupId,
    instanceId,
    runId,
  }: InstanceRestoreJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const backup = await db.findOne(Backup, {
      where: { id: backupId },
      relations: { storage: true },
    });
    const instance = await db.findOneBy(Instance, { id: instanceId });
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    if (!backup || !instance || !server || instance.status === 'removing') {
      await this.runs.finish(runId, { ok: false, unreachable: false });
      if (instance)
        await this.record(instance, backup, 'failed', claimed.actorId);
      return;
    }

    // In the cluster a stopped instance is `stopped` all along, so that after a
    // restart of Zillsh it isn't started.
    const inCluster = server.kind === 'cluster';
    if (!inCluster || instance.status !== 'stopped')
      await this.setStatus(instance, 'updating');
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_restore',
      async () => ({
        zill_instance_id: instance.id,
        zill_backup_key: backup.key,
        // Its recorded kind: a database-only one keeps the instance's filestore.
        zill_backup_filestore: backup.filestore,
        ...(await this.stores.playbookVars(backup.storage, server)),
      }),
    );
    if (!outcome.ok)
      await clusterFolderHint(this.dataSource, runId, backup.storage, server);
    await this.runs.finish(runId, outcome);
    // A failed restore may leave the database half replaced; in the cluster
    // the instance still has its own data. A stopped instance stays stopped:
    // instance_restore doesn't start it (T-089).
    await this.setStatus(
      instance,
      !outcome.ok
        ? inCluster
          ? instance.status
          : 'failed'
        : instance.status === 'stopped'
          ? 'stopped'
          : 'running',
    );
    // A restore's run has no link to its instance: the instance goes with it.
    if (!outcome.ok) await this.alerts.runFailed(runId, instance);
    await this.record(
      instance,
      backup,
      outcome.ok ? 'succeeded' : 'failed',
      claimed.actorId,
    );
    // After the instance's status is recorded. Never throws.
    if (outcome.ok)
      await this.alerts.succeeded({
        kind: 'restore_succeeded',
        instanceId: instance.id,
        backupId: backup.id,
      });
  }

  /** Never over `removing`: the removal queued meanwhile runs next. */
  private async setStatus(instance: Instance, status: Instance['status']) {
    await this.dataSource.query(
      `UPDATE instances SET status = $2 WHERE id = $1 AND status <> 'removing'`,
      [instance.id, status],
    );
    await this.activity.changed(instance.teamId, {
      kind: 'instance',
      id: instance.id,
    });
  }

  private record(
    instance: Instance,
    backup: Backup | null,
    outcome: Outcome,
    actorId: string | null,
  ) {
    const { teamId } = instance;
    return this.activity.record({
      teamId,
      kind: `restore.${outcome}`,
      message: `Restore into ${instance.name} ${outcome}`,
      link: `${instanceLink(teamId, instance.id)}/backups`,
      instanceId: instance.id,
      // The backup's instance, as on restore.queued: its feed shows its copy going elsewhere.
      relatedInstanceId:
        backup && backup.sourceInstanceId !== instance.id
          ? backup.sourceInstanceId
          : null,
      serverId: instance.serverId,
      actorId,
    });
  }
}

/**
 * backup.export: builds Odoo's zip of a full backup beside it in its storage
 * (backup_export, decision 0015), on the run's server, and records its size.
 * Nothing goes to Activity: the run's log is the story, and `changed` tells
 * the pages to read the backup's download again.
 */
@Injectable()
export class BackupExport {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly stores: BackupStores,
    private readonly activity: ActivityService,
  ) {}

  async run({ backupId, runId }: BackupExportJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const backup = await db.findOne(Backup, {
      where: { id: backupId },
      relations: { storage: true },
    });
    const [run] = (await this.dataSource.query(
      'SELECT server_id FROM runs WHERE id = $1',
      [runId],
    )) as { server_id: string }[];
    const server = run && (await db.findOneBy(Server, { id: run.server_id }));
    if (!backup || !server) {
      await this.dataSource.query(
        'UPDATE runs SET log = log || $2 WHERE id = $1',
        [runId, 'Zillsh: the backup was deleted, so its zip was not built.\n'],
      );
      await this.runs.finish(runId, { ok: false, unreachable: false });
      return;
    }
    const outcome = await this.runs.execute(
      runId,
      server,
      'backup_export',
      async () => ({
        zill_backup_key: backup.key,
        ...(await this.stores.playbookVars(backup.storage, server)),
      }),
    );
    if (!outcome.ok)
      await clusterFolderHint(this.dataSource, runId, backup.storage, server);
    await this.runs.finish(runId, outcome);
    // Only a run that succeeded built a whole zip (playbook-contract.md).
    if (outcome.ok)
      await db.update(Backup, backup.id, {
        zipBytes: bytes(outcome.result?.zip_bytes) ?? '0',
      });
    await this.activity.changed(backup.teamId, {
      kind: 'backup',
      id: backup.id,
    });
  }
}

/**
 * Every hour: a backup for each running or stopped production instance
 * whose storage is ready, without a scheduled one in 24 hours. Its storage
 * is the one it picked, else its team's default.
 */
@Injectable()
export class BackupSchedule implements OnModuleInit {
  private readonly logger = new Logger(BackupSchedule.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly backups: BackupsService,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    await this.queue.upsertJobScheduler(
      'backup-schedule',
      { every: 60 * 60_000 },
      { name: BACKUP_SCHEDULE },
    );
  }

  /** Queues the backups that are due; returns the instances it queued them for. */
  async queueDue(now = new Date()): Promise<string[]> {
    const due: { instance_id: string; team_id: string }[] =
      await this.dataSource.query(
        `SELECT i.id AS instance_id, i.team_id
         FROM instances i
         JOIN backup_storages s ON s.team_id = i.team_id
           AND (s.id = i.backup_storage_id OR (i.backup_storage_id IS NULL AND s.is_default))
         WHERE i.production AND i.status IN ('running', 'stopped') AND s.status = 'ready'
           AND NOT EXISTS (
             SELECT 1 FROM backups b
             WHERE b.instance_id = i.id AND b.kind = 'scheduled'
               AND (b.status IN ('queued', 'running') OR (b.status = 'success' AND b.created_at > $1)))`,
        [new Date(now.getTime() - DAY_MS)],
      );
    const queued: string[] = [];
    for (const row of due) {
      try {
        await this.backups.backUp(
          row.team_id,
          row.instance_id,
          null,
          'scheduled',
        );
        queued.push(row.instance_id);
      } catch (error) {
        // One instance that cannot be backed up does not stop the others.
        this.logger.error(
          `Scheduled backup of instance ${row.instance_id} not queued: ${(error as Error).message}`,
        );
      }
    }
    return queued;
  }
}
