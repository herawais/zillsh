import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager, Raw } from 'typeorm';
import { type Page, paging } from '../../common/pagination.js';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  INSTANCE_CONFIGURE,
  INSTANCE_RESTART,
  type InstanceConfigureJob,
  type InstanceRestartJob,
} from '../../engine/jobs.js';
import { ActivityService } from '../activity/activity.service.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Run } from '../servers/entities.js';
import type { Role } from '../teams/roles.js';
import { conflict } from './conflict.js';
import { lockReadyServer } from './server-ready.js';
import { inOrder } from './convergence.js';
import type {
  RestartDto,
  SavedSettingsDto,
  SaveSettingsDto,
  SettingsFileDto,
  SettingsVersionDto,
  SettingsVersionsQuery,
} from './dto.js';
import {
  Instance,
  Repository,
  type SettingsKind,
  SettingsVersion,
} from './entities.js';
import { repositoryName } from './git.js';
import { allowed } from './permissions.js';
import {
  describeProblem,
  FILE_NAMES,
  FILE_PATHS,
  type FilePath,
  maskConf,
  planSave,
  settingsProblems,
  versionsToPrune,
} from './settings-files.js';
import { appliedVersion, storedText, textOf } from './settings-store.js';
import { UpdatesService } from './updates.service.js';
import { instanceLink } from './views.js';

/** The kind a path names; any other path is 404. */
function kindOf(path: string): SettingsKind {
  if (!Object.hasOwn(FILE_PATHS, path))
    throw new NotFoundException('No such settings file');
  return FILE_PATHS[path as FilePath];
}

/**
 * An instance's odoo.conf lines and requirements.txt as versioned files
 * (T-068). Saving stores a pending version and queues instance_configure,
 * which makes it applied or failed. Developers read odoo.conf masked.
 */
@Injectable()
export class SettingsService {
  constructor(
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly updates: UpdatesService,
    private readonly activity: ActivityService,
  ) {}

  async get(
    teamId: string,
    instanceId: string,
    path: string,
    role: Role,
  ): Promise<SettingsFileDto> {
    const kind = kindOf(path);
    const instance = await this.updates.find(teamId, instanceId);
    const db = this.dataSource.manager;
    const show = this.view(kind, role);
    const applied = await appliedVersion(db, instance.id, kind);
    const pending = await db.findOne(SettingsVersion, {
      where: { instanceId: instance.id, kind, status: 'pending' },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    // Newer than the applied one, compared in Postgres, to the microsecond.
    const failed = await db.findOne(SettingsVersion, {
      where: {
        instanceId: instance.id,
        kind,
        status: 'failed',
        ...(applied && {
          createdAt: Raw(
            (column) =>
              `${column} > (SELECT created_at FROM settings_versions WHERE id = :appliedId)`,
            { appliedId: applied.id },
          ),
        }),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    return {
      kind: path as FilePath,
      managed:
        kind === 'odoo_conf' && instance.managedConf !== null
          ? show(instance.managedConf)
          : null,
      text: applied ? show(textOf(applied, this.secrets)) : '',
      versionId: applied?.id ?? null,
      pending: pending && { versionId: pending.id, runId: pending.runId },
      lastFailed: failed && {
        versionId: failed.id,
        runId: failed.runId,
        error: failed.error ?? 'The run failed: see its log',
      },
      repositories:
        kind === 'requirements'
          ? inOrder(
              await db.findBy(Repository, { instanceId: instance.id }),
            ).map((r) => ({
              id: r.id,
              name: repositoryName(r.url),
              kind: r.kind,
              requirements: r.requirements,
            }))
          : null,
    };
  }

  /** Newest first. */
  async versions(
    teamId: string,
    instanceId: string,
    path: string,
    query: SettingsVersionsQuery,
    role: Role,
  ): Promise<Page<SettingsVersionDto>> {
    const kind = kindOf(path);
    const instance = await this.updates.find(teamId, instanceId);
    const { take, skip } = paging(query);
    const [rows, total] = await this.dataSource.manager.findAndCount(
      SettingsVersion,
      {
        where: { instanceId: instance.id, kind },
        relations: { creator: true },
        order: { createdAt: 'DESC', id: 'DESC' },
        take,
        skip,
      },
    );
    const show = this.view(kind, role);
    return {
      rows: rows.map((v) => this.toDto(v, show(textOf(v, this.secrets)))),
      total,
    };
  }

  /**
   * Saves a new version: a pending one and the run that applies it (202), or
   * nothing when the text is the current file's (200). Restoring an older
   * version is saving its text again.
   */
  async save(
    teamId: string,
    instanceId: string,
    path: string,
    input: SaveSettingsDto,
    userId: string,
  ): Promise<{ queued: boolean; body: SavedSettingsDto }> {
    const kind = kindOf(path);
    const problems = settingsProblems(kind, input.text);
    if (problems.length)
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: problems.map(describeProblem),
        errors: problems,
      });

    const saved = await this.dataSource.transaction(async (manager) => {
      const instance = await this.updates.lock(manager, teamId, instanceId);
      if (instance.status === 'removing')
        throw conflict('removing', 'This instance is being removed');
      if (!instance.currentUpdateId)
        throw conflict(
          'no_database',
          'This instance has no database yet: change its settings once an update created it',
        );
      const current = await appliedVersion(manager, instance.id, kind);
      const outcome = planSave(
        input,
        current && { id: current.id, text: textOf(current, this.secrets) },
        await this.updates.active(manager, instance),
      );
      if (outcome === 'stale')
        throw conflict(
          'conflict',
          `${FILE_NAMES[kind]} changed since you opened it: reload it, then make your change again`,
        );
      if (outcome === 'busy')
        throw conflict(
          'busy',
          'Something is running on this instance: save once it finishes',
        );
      if (outcome === 'unchanged') return null;

      await lockReadyServer(manager, instance.serverId);
      const run = await manager.save(
        manager.create(Run, {
          serverId: instance.serverId,
          playbook: 'instance_configure',
          status: 'queued',
          createdBy: userId,
        }),
      );
      const version = await manager.save(
        manager.create(SettingsVersion, {
          instanceId: instance.id,
          kind,
          text: storedText(kind, input.text, this.secrets),
          status: 'pending',
          runId: run.id,
          createdBy: userId,
        }),
      );
      await this.prune(manager, instance.id, kind, [
        version.id,
        ...(current ? [current.id] : []),
      ]);
      return { instance, version };
    });
    if (!saved) return { queued: false, body: { version: null, runId: null } };

    const { instance, version } = saved;
    await this.enqueue(version);
    await this.activity.record({
      teamId,
      kind: 'settings.queued',
      message: `Change to ${FILE_NAMES[kind]} of ${instance.name} queued`,
      link: `${instanceLink(teamId, instance.id)}/settings`,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId: userId,
    });
    await this.activity.changed(teamId, {
      kind: 'settings',
      id: version.id,
      instanceId: instance.id,
    });
    const stored = await this.dataSource.manager.findOneOrFail(
      SettingsVersion,
      { where: { id: version.id }, relations: { creator: true } },
    );
    return {
      queued: true,
      body: { version: this.toDto(stored, input.text), runId: version.runId },
    };
  }

  /**
   * Restart (T-071): Odoo restarts with its current settings, through
   * instance_configure with both files as applied. Refused (409) while it is
   * being removed, before an update created its database, and while anything
   * runs on it.
   */
  async restart(
    teamId: string,
    instanceId: string,
    userId: string,
  ): Promise<RestartDto> {
    const { instance, run } = await this.dataSource.transaction(
      async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        if (instance.status === 'removing')
          throw conflict('removing', 'This instance is being removed');
        if (!instance.currentUpdateId)
          throw conflict(
            'no_database',
            'This instance has no database yet: restart it once an update created it',
          );
        if (await this.updates.active(manager, instance))
          throw conflict(
            'busy',
            'Something is running on this instance: restart it once that finishes',
          );
        await lockReadyServer(manager, instance.serverId);
        const run = await manager.save(
          manager.create(Run, {
            serverId: instance.serverId,
            playbook: 'instance_configure',
            status: 'queued',
            createdBy: userId,
          }),
        );
        await manager.update(Instance, instance.id, { restartRunId: run.id });
        return { instance, run };
      },
    );
    const job: InstanceRestartJob = { instanceId: instance.id, runId: run.id };
    try {
      await this.queue.add(INSTANCE_RESTART, job, {
        jobId: run.id,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever, and keep the instance busy.
      await this.dataSource.manager.update(Run, run.id, {
        status: 'failed',
        log: 'Could not queue the job. Is Redis running?',
      });
      throw new ServiceUnavailableException(
        'Could not queue the job. Try again.',
      );
    }
    await this.activity.changed(teamId, { kind: 'instance', id: instance.id });
    return { runId: run.id };
  }

  /** At most 50 versions of the file: the newest, and always the applied one. */
  private async prune(
    manager: EntityManager,
    instanceId: string,
    kind: SettingsKind,
    keep: string[],
  ) {
    const versions = await manager.find(SettingsVersion, {
      select: { id: true, createdAt: true },
      where: { instanceId, kind },
    });
    const pruned = versionsToPrune(versions, keep);
    if (pruned.length) await manager.delete(SettingsVersion, pruned);
  }

  private async enqueue(version: SettingsVersion) {
    const runId = version.runId as string;
    const job: InstanceConfigureJob = { versionId: version.id, runId };
    try {
      await this.queue.add(INSTANCE_CONFIGURE, job, {
        jobId: runId,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever, and the version stay pending.
      const error = 'Could not queue the job. Is Redis running?';
      await this.dataSource.transaction(async (manager) => {
        await manager.update(Run, runId, { status: 'failed', log: error });
        await manager.update(
          SettingsVersion,
          { id: version.id, status: 'pending' },
          { status: 'failed', error },
        );
      });
      throw new ServiceUnavailableException(
        'Could not queue the job. Try again.',
      );
    }
  }

  /** How a role sees a file's text: odoo.conf masked for developers. */
  private view(kind: SettingsKind, role: Role) {
    return (text: string) =>
      kind === 'odoo_conf' && !allowed(role, 'unmasked')
        ? maskConf(text)
        : text;
  }

  private toDto(version: SettingsVersion, text: string): SettingsVersionDto {
    return {
      id: version.id,
      status: version.status,
      text,
      runId: version.runId,
      error: version.error,
      createdBy: version.creator
        ? { id: version.creator.id, name: version.creator.name }
        : null,
      createdAt: version.createdAt,
    };
  }
}
