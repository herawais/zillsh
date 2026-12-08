import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, In } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import { BackupsService } from '../../modules/backups/backups.service.js';
import {
  Backup,
  type BackupStatus,
  BackupStorage,
} from '../../modules/backups/entities.js';
import {
  deleteBackups,
  type StorageAccess,
} from '../../modules/backups/storage.js';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { Instance } from '../../modules/projects/entities.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import {
  BACKUP_SCHEDULE,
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
/** An instance with its branch and project: activity names them. */
const withProject = { branch: { project: true } } as const;

/** The storage variables both playbooks take (playbook-contract.md); the secret is decrypted here, in memory only. */
function storageVars(storage: BackupStorage, secrets: SecretBox) {
  return {
    zill_s3_endpoint: storage.endpoint,
    zill_s3_region: storage.region,
    zill_s3_bucket: storage.bucket,
    zill_s3_access_key: storage.accessKey,
    zill_s3_secret_key: secrets.decrypt(storage.secretKey),
  };
}

/** instance.backup: copies an instance's database and filestore to its team's storage. */
@Injectable()
export class InstanceBackup {
  private readonly logger = new Logger(InstanceBackup.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly secrets: SecretBox,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
  ) {}

  async run({ backupId, runId }: InstanceBackupJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const backup = await db.findOneBy(Backup, { id: backupId });
    const instance = backup?.instanceId
      ? await db.findOne(Instance, {
          where: { id: backup.instanceId },
          relations: withProject,
        })
      : null;
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    const storage =
      backup && (await db.findOneBy(BackupStorage, { teamId: backup.teamId }));
    if (!backup || !instance || !server || !storage) {
      await this.runs.finish(runId, { ok: false, unreachable: false });
      if (backup) await this.setStatus(backup, 'failed');
      // Without its instance there is nothing to name: its removal tells the story.
      if (backup && instance)
        await this.record(backup, instance, 'failed', claimed.actorId);
      return;
    }

    await this.setStatus(backup, 'running');
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_backup',
      () => ({
        zill_instance_id: instance.id,
        zill_backup_key: backup.key,
        ...storageVars(storage, this.secrets),
      }),
    );
    await this.runs.finish(runId, outcome);
    if (!outcome.ok) {
      await this.setStatus(backup, 'failed');
      await this.alerts.runFailed(runId);
      // A backup that failed during its upload can leave partial objects at its key.
      await deleteBackups(this.access(storage), [backup.key]).catch(
        (error: Error) =>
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
    if (backup.kind === 'scheduled')
      await this.applyRetention(instance.id, storage).catch((error: Error) =>
        // The backup itself succeeded; the next one retries the clean-up.
        this.logger.error(
          `Retention for instance ${instance.id} failed: ${error.message}`,
        ),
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
    const { branch } = instance;
    return this.activity.record({
      teamId: backup.teamId,
      kind: `backup.${outcome}`,
      message: `${backup.kind === 'scheduled' ? 'Scheduled backup' : 'Backup'} of ${branch.name} on ${branch.project.name} ${outcome}`,
      link: `/teams/${backup.teamId}/projects/${branch.projectId}/instances/${instance.id}`,
      projectId: branch.projectId,
      branch: branch.name,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId,
    });
  }

  /** Deletes the instance's scheduled backups its team's policy no longer keeps: files first, then rows. */
  async applyRetention(
    instanceId: string,
    storage: BackupStorage,
  ): Promise<void> {
    const db = this.dataSource.manager;
    const scheduled = await db.find(Backup, {
      where: { instanceId, kind: 'scheduled', status: 'success' },
      select: { id: true, key: true, createdAt: true },
    });
    const ids = expired(scheduled, storage);
    if (!ids.length) return;
    await deleteBackups(
      this.access(storage),
      scheduled.filter((b) => ids.includes(b.id)).map((b) => b.key),
    );
    await db.delete(Backup, { id: In(ids) });
  }

  private access(storage: BackupStorage): StorageAccess {
    return {
      endpoint: storage.endpoint,
      region: storage.region,
      bucket: storage.bucket,
      accessKey: storage.accessKey,
      secretKey: this.secrets.decrypt(storage.secretKey),
    };
  }
}

/** instance.restore: replaces an instance's database and filestore with a backup's. */
@Injectable()
export class InstanceRestore {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly secrets: SecretBox,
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
    const backup = await db.findOneBy(Backup, { id: backupId });
    const instance = await db.findOne(Instance, {
      where: { id: instanceId },
      relations: withProject,
    });
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    const storage =
      backup && (await db.findOneBy(BackupStorage, { teamId: backup.teamId }));
    if (
      !backup ||
      !instance ||
      !server ||
      !storage ||
      instance.status === 'removing'
    ) {
      await this.runs.finish(runId, { ok: false, unreachable: false });
      if (instance)
        await this.record(instance, backup, 'failed', claimed.actorId);
      return;
    }

    await db.update(Instance, instance.id, { status: 'deploying' });
    await this.instanceChanged(instance);
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_restore',
      () => ({
        zill_instance_id: instance.id,
        zill_backup_key: backup.key,
        ...storageVars(storage, this.secrets),
      }),
    );
    await this.runs.finish(runId, outcome);
    await db.update(Instance, instance.id, {
      status: outcome.ok ? 'running' : 'failed',
    });
    await this.instanceChanged(instance);
    if (!outcome.ok) await this.alerts.runFailed(runId);
    await this.record(
      instance,
      backup,
      outcome.ok ? 'succeeded' : 'failed',
      claimed.actorId,
    );
  }

  private instanceChanged(instance: Instance) {
    return this.activity.changed(instance.branch.project.teamId, {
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
    const { branch } = instance;
    const { teamId } = branch.project;
    return this.activity.record({
      teamId,
      kind: `restore.${outcome}`,
      message: `Restore into ${branch.name} on ${branch.project.name} ${outcome}`,
      link: `/teams/${teamId}/projects/${branch.projectId}/instances/${instance.id}`,
      projectId: branch.projectId,
      branch: branch.name,
      instanceId: instance.id,
      // The backup's instance, as on restore.queued: production's feed shows its copy going to staging.
      relatedInstanceId:
        backup && backup.sourceInstanceId !== instance.id
          ? backup.sourceInstanceId
          : null,
      serverId: instance.serverId,
      actorId,
    });
  }
}

/** Every hour: a backup for each running production instance without a scheduled one in 24 hours. */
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
    const due: {
      instance_id: string;
      team_id: string;
      project_id: string;
      branch: string;
    }[] = await this.dataSource.query(
      `SELECT i.id AS instance_id, p.team_id, p.id AS project_id, br.name AS branch
         FROM instances i
         JOIN branches br ON br.id = i.branch_id
         JOIN projects p ON p.id = br.project_id
         JOIN backup_storages s ON s.team_id = p.team_id
         WHERE br.stage = 'production' AND i.status = 'running'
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
          row.project_id,
          row.branch,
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
