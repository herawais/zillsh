import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, ILike, Repository } from 'typeorm';
import { contains, type Page, paging } from '../../common/pagination.js';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  INSTANCE_BACKUP,
  INSTANCE_RESTORE,
  type InstanceBackupJob,
  type InstanceRestoreJob,
} from '../../engine/jobs.js';
import { ActivityService } from '../activity/activity.service.js';
import { Branch, Instance, Project } from '../projects/entities.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Run } from '../servers/entities.js';
import type {
  BackupDto,
  BackupsQuery,
  DownloadDto,
  StorageDto,
  StorageInputDto,
} from './dto.js';
import { Backup, BackupStorage } from './entities.js';
import {
  backupKey,
  checkAccess,
  downloadLinks,
  type StorageAccess,
} from './storage.js';

const toStorage = (s: BackupStorage): StorageDto => ({
  endpoint: s.endpoint,
  region: s.region,
  bucket: s.bucket,
  prefix: s.prefix,
  accessKey: s.accessKey,
  keepDaily: s.keepDaily,
  keepWeekly: s.keepWeekly,
  keepMonthly: s.keepMonthly,
});

const toBackup = (b: Backup): BackupDto => ({
  id: b.id,
  instanceId: b.instanceId,
  hostname: b.sourceHostname,
  kind: b.kind,
  status: b.status,
  runId: b.runId,
  databaseBytes: b.databaseBytes === null ? null : Number(b.databaseBytes),
  filestoreBytes: b.filestoreBytes === null ? null : Number(b.filestoreBytes),
  createdAt: b.createdAt,
});

@Injectable()
export class BackupsService {
  constructor(
    @InjectRepository(BackupStorage)
    private readonly storages: Repository<BackupStorage>,
    @InjectRepository(Backup) private readonly backups: Repository<Backup>,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly activity: ActivityService,
  ) {}

  async getStorage(teamId: string): Promise<StorageDto> {
    const storage = await this.storages.findOneBy({ teamId });
    if (!storage)
      throw new NotFoundException('This team has no backup storage yet');
    return toStorage(storage);
  }

  async setStorage(
    teamId: string,
    input: StorageInputDto,
  ): Promise<StorageDto> {
    const existing = await this.storages.findOneBy({ teamId });
    const secretKey =
      input.secretKey ?? (existing && this.secrets.decrypt(existing.secretKey));
    if (!secretKey) throw new BadRequestException('secretKey is required');
    const access: StorageAccess = {
      endpoint: input.endpoint.replace(/\/$/, ''),
      region: input.region,
      bucket: input.bucket,
      accessKey: input.accessKey,
      secretKey,
    };
    try {
      await checkAccess(access, input.prefix ?? '');
    } catch (error) {
      throw new UnprocessableEntityException(
        `Zillsh could not write to this storage: ${(error as Error).name}: ${(error as Error).message}`,
      );
    }
    const saved = await this.storages.save({
      teamId,
      endpoint: access.endpoint,
      region: access.region,
      bucket: access.bucket,
      prefix: input.prefix ?? '',
      accessKey: access.accessKey,
      secretKey: this.secrets.encrypt(secretKey),
      keepDaily: input.keepDaily ?? existing?.keepDaily ?? 7,
      keepWeekly: input.keepWeekly ?? existing?.keepWeekly ?? 4,
      keepMonthly: input.keepMonthly ?? existing?.keepMonthly ?? 3,
    });
    return toStorage(saved);
  }

  /** Newest first; `q` searches the source host name. Filters apply before counting. */
  async list(teamId: string, query: BackupsQuery): Promise<Page<BackupDto>> {
    const { instanceId, projectId, status, q } = query;
    const [rows, total] = await this.backups.findAndCount({
      where: {
        teamId,
        ...(instanceId ? { instanceId } : {}),
        ...(projectId ? { projectId } : {}),
        ...(status ? { status } : {}),
        ...(q ? { sourceHostname: ILike(contains(q)) } : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      ...paging(query),
    });
    return { rows: rows.map(toBackup), total };
  }

  /** A backup of a branch's instance, made now (or by the schedule, T-031). */
  async backUp(
    teamId: string,
    projectId: string,
    branchName: string,
    userId: string | null,
    kind: 'manual' | 'scheduled' = 'manual',
  ): Promise<BackupDto> {
    const { backup, run, projectName, serverId } =
      await this.dataSource.transaction(async (manager) => {
        const storage = await manager.findOneBy(BackupStorage, { teamId });
        if (!storage)
          throw new ConflictException("Set up the team's backup storage first");
        const project = await manager.findOneBy(Project, {
          id: projectId,
          teamId,
        });
        const branch =
          project &&
          (await manager.findOneBy(Branch, { projectId, name: branchName }));
        const instance =
          branch &&
          (await manager.findOneBy(Instance, { branchId: branch.id }));
        if (!project || !branch)
          throw new NotFoundException('Branch not found');
        if (!instance || instance.status !== 'running')
          throw new ConflictException(
            'Only a running instance can be backed up',
          );

        const run = await manager.save(
          manager.create(Run, {
            serverId: instance.serverId,
            playbook: 'instance_backup',
            status: 'queued',
            createdBy: userId,
          }),
        );
        const backup = await manager.save(
          manager.create(Backup, {
            teamId,
            instanceId: instance.id,
            sourceInstanceId: instance.id,
            sourceHostname: instance.hostname,
            projectId,
            kind,
            key: backupKey(storage.prefix, teamId, project.slug, instance.id),
            status: 'queued',
            runId: run.id,
            createdBy: userId,
          }),
        );
        return {
          backup,
          run,
          projectName: project.name,
          serverId: instance.serverId,
        };
      });
    const job: InstanceBackupJob = { backupId: backup.id, runId: run.id };
    await this.enqueue(INSTANCE_BACKUP, job, run.id);
    await this.activity.record({
      teamId,
      kind: 'backup.queued',
      message: `${kind === 'scheduled' ? 'Scheduled backup' : 'Backup'} of ${branchName} on ${projectName} queued`,
      link: `/teams/${teamId}/projects/${projectId}/instances/${backup.instanceId}`,
      projectId,
      branch: branchName,
      instanceId: backup.instanceId,
      serverId,
      actorId: userId,
    });
    return toBackup(backup);
  }

  async restore(
    teamId: string,
    backupId: string,
    instanceId: string,
    confirm: string,
    userId: string,
  ) {
    const queued = await this.dataSource.transaction(async (manager) => {
      const backup = await manager.findOneBy(Backup, { id: backupId, teamId });
      if (!backup) throw new NotFoundException('Backup not found');
      if (backup.status !== 'success')
        throw new ConflictException('Only a finished backup can be restored');
      const instance = await manager.findOne(Instance, {
        where: { id: instanceId },
        relations: { branch: { project: true } },
        lock: { mode: 'pessimistic_write', tables: ['instances'] },
      });
      if (!instance || instance.branch.project.teamId !== teamId)
        throw new NotFoundException('Instance not found');
      if (confirm !== instance.hostname)
        throw new BadRequestException(
          "Type the instance's host name to confirm the restore",
        );
      if (
        instance.branch.stage === 'production' &&
        backup.projectId !== instance.branch.projectId
      )
        throw new ConflictException(
          'Production only takes backups of its own project',
        );
      if (instance.status === 'removing')
        throw new ConflictException('This instance is being removed');
      const run = await manager.save(
        manager.create(Run, {
          serverId: instance.serverId,
          playbook: 'instance_restore',
          status: 'queued',
          createdBy: userId,
        }),
      );
      return { run, backup, instance };
    });
    const { run, backup, instance } = queued;
    const job: InstanceRestoreJob = { backupId, instanceId, runId: run.id };
    await this.enqueue(INSTANCE_RESTORE, job, run.id);
    const { branch } = instance;
    await this.activity.record({
      teamId,
      kind: 'restore.queued',
      message: `Restore into ${branch.name} on ${branch.project.name} queued, from a backup of ${backup.sourceHostname}`,
      link: `/teams/${teamId}/projects/${branch.projectId}/instances/${instanceId}`,
      projectId: branch.projectId,
      branch: branch.name,
      instanceId,
      // The backup's instance: production's feed shows its copy going to staging.
      relatedInstanceId:
        backup.sourceInstanceId === instanceId ? null : backup.sourceInstanceId,
      serverId: instance.serverId,
      actorId: userId,
    });
    return { runId: run.id };
  }

  async download(teamId: string, backupId: string): Promise<DownloadDto> {
    const backup = await this.backups.findOneBy({ id: backupId, teamId });
    if (!backup) throw new NotFoundException('Backup not found');
    if (backup.status !== 'success')
      throw new ConflictException('This backup has not finished');
    const storage = await this.storages.findOneBy({ teamId });
    if (!storage)
      throw new ConflictException("The team's backup storage is not set up");
    return downloadLinks(
      {
        endpoint: storage.endpoint,
        region: storage.region,
        bucket: storage.bucket,
        accessKey: storage.accessKey,
        secretKey: this.secrets.decrypt(storage.secretKey),
      },
      backup.key,
    );
  }

  private async enqueue(
    name: string,
    data: InstanceBackupJob | InstanceRestoreJob,
    runId: string,
  ) {
    try {
      await this.queue.add(name, data, {
        jobId: runId,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever: record why it failed instead.
      await this.dataSource.manager.update(Run, runId, {
        status: 'failed',
        log: 'Could not queue the job. Is Redis running?',
      });
      throw new ServiceUnavailableException(
        'Could not queue the job. Try again.',
      );
    }
  }
}
