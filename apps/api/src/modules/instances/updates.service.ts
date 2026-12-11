import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager, IsNull } from 'typeorm';
import { contains, type Page, paging } from '../../common/pagination.js';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  INSTANCE_REMOVE,
  INSTANCE_UPDATE,
  type InstanceRemoveJob,
  type InstanceUpdateJob,
} from '../../engine/jobs.js';
import { ActivityService } from '../activity/activity.service.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Run } from '../servers/entities.js';
import type {
  QueuedUpdateDto,
  UpdateDto,
  UpdateLogDto,
  UpdatesQuery,
  WebhookResultDto,
} from './dto.js';
import {
  type DatabaseMode,
  Instance,
  Repository,
  Update,
  type UpdateTrigger,
  type Upgrade,
} from './entities.js';
import { repositoryName } from './git.js';
import { newAdminPassword } from './rules.js';
import { lockReadyServer } from './server-ready.js';
import { toUpgrade } from './upgrade.js';
import {
  instanceLink,
  toUpdateDto,
  updateLink,
  updateSubject,
} from './views.js';
import { readWebhook, verifySignature } from './webhook.js';

export const INSTANCE_ID = /^[a-z0-9]{8}$/;

export interface UpdateRequest {
  trigger: UpdateTrigger;
  upgrade: Upgrade;
  database: DatabaseMode;
  /** Every repository to its head; true for Update now and creating the database. */
  toHeads?: boolean;
  copyFrom?: Instance | null;
  userId: string | null;
}

/** An update inserted inside a transaction, to announce once it commits. */
export interface Inserted {
  update: Update;
  run: Run;
  instance: Instance;
  request: UpdateRequest;
  /** For a create: the admin password, to show once. Stored only encrypted. */
  adminPassword: string | null;
}

/**
 * Queues and lists updates. Other services insert updates inside their own
 * transactions with `insert`, then `announce` them once committed: the job
 * reaches the queue and the team's activity only for a stored update.
 */
@Injectable()
export class UpdatesService {
  constructor(
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly activity: ActivityService,
  ) {}

  /** The team's instance, locked for the rest of the transaction. 404 for another team's. */
  async lock(
    manager: EntityManager,
    teamId: string,
    instanceId: string,
  ): Promise<Instance> {
    const instance = INSTANCE_ID.test(instanceId)
      ? await manager.findOne(Instance, {
          where: { id: instanceId, teamId },
          lock: { mode: 'pessimistic_write' },
        })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    return instance;
  }

  /** Refuses changes to an instance that is being removed. */
  notRemoving(instance: Instance) {
    if (instance.status === 'removing')
      throw new ConflictException('This instance is being removed');
  }

  /** Whether one of the instance's updates is queued or running. */
  async busy(manager: EntityManager, instanceId: string): Promise<boolean> {
    const [row] = (await manager.query(
      `SELECT 1 FROM updates u JOIN runs r ON r.id = u.run_id
       WHERE u.instance_id = $1 AND r.status IN ('queued', 'running') LIMIT 1`,
      [instanceId],
    )) as unknown[];
    return row !== undefined;
  }

  /**
   * Whether anything runs on the instance: an update, a settings change, a
   * restart or a backup queued or running, or a restore or removal running
   * (its status). Settings changes and restarts wait for none of them.
   */
  async active(manager: EntityManager, instance: Instance): Promise<boolean> {
    if (['creating', 'updating', 'removing'].includes(instance.status))
      return true;
    const [row] = (await manager.query(
      `SELECT 1 FROM runs r WHERE r.status IN ('queued', 'running') AND r.id IN (
         SELECT run_id FROM updates WHERE instance_id = $1
         UNION ALL SELECT run_id FROM settings_versions WHERE instance_id = $1
         UNION ALL SELECT run_id FROM backups WHERE instance_id = $1
         UNION ALL SELECT restart_run_id FROM instances WHERE id = $1)
       LIMIT 1`,
      [instance.id],
    )) as unknown[];
    return row !== undefined;
  }

  /**
   * Whether a change to the instance (domain, Production, repositories, a
   * push) gets an update: once an update created its database, or while the
   * one creating it runs. While that one is only queued, it reads the change
   * when it starts; after a failed creation the change is only stored, and
   * the Update now that creates the database applies it.
   */
  async follows(manager: EntityManager, instance: Instance) {
    if (instance.currentUpdateId !== null) return true;
    const [row] = (await manager.query(
      `SELECT 1 FROM updates u JOIN runs r ON r.id = u.run_id
       WHERE u.instance_id = $1 AND r.status = 'running' LIMIT 1`,
      [instance.id],
    )) as unknown[];
    return row !== undefined;
  }

  async insert(
    manager: EntityManager,
    instance: Instance,
    request: UpdateRequest,
  ): Promise<Inserted> {
    await lockReadyServer(manager, instance.serverId);
    const run = await manager.save(
      manager.create(Run, {
        serverId: instance.serverId,
        playbook: 'instance_deploy',
        status: 'queued',
        createdBy: request.userId,
      }),
    );
    const adminPassword =
      request.database === 'create' ? newAdminPassword() : null;
    const update = await manager.save(
      manager.create(Update, {
        instanceId: instance.id,
        runId: run.id,
        trigger: request.trigger,
        upgrade: request.upgrade,
        database: request.database,
        toHeads: request.toHeads ?? request.database === 'create',
        copyFromId: request.copyFrom?.id ?? null,
        createdBy: request.userId,
        adminPassword: adminPassword && this.secrets.encrypt(adminPassword),
      }),
    );
    return { update, run, instance, request, adminPassword };
  }

  /** After the commit: the job, then the team's activity. `detail` ends the message. */
  async announce(
    { update, run, instance, request }: Inserted,
    detail?: string,
  ): Promise<UpdateDto> {
    const job: InstanceUpdateJob = { updateId: update.id, runId: run.id };
    await this.enqueue(INSTANCE_UPDATE, job, run.id);
    const subject = updateSubject(
      update,
      instance.name,
      request.copyFrom?.name,
    );
    await this.activity.record({
      teamId: instance.teamId,
      kind: 'update.queued',
      message: `${subject} queued${detail ? `: ${detail}` : ''}`,
      link: updateLink(instance.teamId, instance.id, update.id),
      instanceId: instance.id,
      relatedInstanceId: request.copyFrom?.id ?? null,
      serverId: instance.serverId,
      actorId: request.userId,
    });
    return toUpdateDto(update, run);
  }

  /**
   * Update now: every repository to its branch's head. "Deploy it", after
   * attaching a repository, is one too, recorded with trigger `repository`.
   * While no update has created the instance's database, this one creates
   * it, with a new admin password shown only in the answer.
   */
  async updateNow(
    teamId: string,
    instanceId: string,
    upgrade: Upgrade | undefined,
    userId: string,
  ): Promise<QueuedUpdateDto> {
    const inserted = await this.dataSource.transaction(async (manager) => {
      const instance = await this.lock(manager, teamId, instanceId);
      this.notRemoving(instance);
      const database: DatabaseMode = instance.currentUpdateId
        ? 'keep'
        : 'create';
      if (database === 'create' && (await this.busy(manager, instance.id)))
        throw new ConflictException(
          "This instance's database is being created: wait for that update to finish",
        );
      const undeployed = await manager.existsBy(Repository, {
        instanceId: instance.id,
        deployedCommit: IsNull(),
      });
      return this.insert(manager, instance, {
        trigger: database === 'keep' && undeployed ? 'repository' : 'manual',
        upgrade: toUpgrade(upgrade, 'none'),
        database,
        toHeads: true,
        userId,
      });
    });
    const update = await this.announce(inserted);
    return inserted.adminPassword
      ? { update, adminPassword: inserted.adminPassword }
      : { update };
  }

  /** Makes this instance's database a neutralized copy of another's. */
  async copy(
    teamId: string,
    instanceId: string,
    fromInstanceId: string,
    upgrade: Upgrade | undefined,
    userId: string,
  ): Promise<QueuedUpdateDto> {
    const inserted = await this.dataSource.transaction(async (manager) => {
      const instance = await this.lock(manager, teamId, instanceId);
      this.notRemoving(instance);
      if (instance.production)
        throw new ConflictException(
          'A production instance cannot be overwritten by a copy',
        );
      if (fromInstanceId === instance.id)
        throw new BadRequestException('An instance cannot copy itself');
      const source = await manager.findOneBy(Instance, {
        id: fromInstanceId,
        teamId,
      });
      if (!source) throw new NotFoundException('Source instance not found');
      if (source.serverId !== instance.serverId)
        throw new ConflictException(
          'The source instance must be on the same server',
        );
      if (source.odooVersion !== instance.odooVersion)
        throw new ConflictException(
          `The source instance must run Odoo ${instance.odooVersion}`,
        );
      if (!source.currentUpdateId || source.status === 'removing')
        throw new ConflictException(
          'The source instance has no database to copy',
        );
      if (!instance.currentUpdateId && (await this.busy(manager, instance.id)))
        throw new ConflictException(
          "This instance's database is being created: wait for that update to finish",
        );
      return this.insert(manager, instance, {
        trigger: 'copy',
        upgrade: toUpgrade(upgrade, 'all'),
        database: 'copy',
        copyFrom: source,
        userId,
      });
    });
    return { update: await this.announce(inserted) };
  }

  /** Newest first; `q` searches the repositories, commits and messages. Filters apply before counting. */
  async list(
    teamId: string,
    instanceId: string,
    query: UpdatesQuery,
  ): Promise<Page<UpdateDto>> {
    await this.find(teamId, instanceId);
    const updates = this.dataSource.manager
      .createQueryBuilder(Update, 'update')
      .innerJoinAndSelect('update.run', 'run')
      .where('update.instanceId = :instanceId', { instanceId });
    if (query.status)
      updates.andWhere('run.status = :status', { status: query.status });
    if (query.trigger)
      updates.andWhere('update.trigger = :trigger', { trigger: query.trigger });
    if (query.q)
      updates.andWhere('update.repositories::text ILIKE :q', {
        q: contains(query.q),
      });
    const { take, skip } = paging(query);
    const [rows, total] = await updates
      .orderBy('update.createdAt', 'DESC')
      .addOrderBy('update.id', 'DESC')
      .limit(take)
      .offset(skip)
      .getManyAndCount();
    return { rows: rows.map((u) => toUpdateDto(u, u.run)), total };
  }

  // ponytail: loads the whole log and slices it; fine while logs are a few MB.
  async get(
    teamId: string,
    instanceId: string,
    updateId: string,
    logOffset = 0,
  ): Promise<UpdateLogDto> {
    await this.find(teamId, instanceId);
    const update = await this.dataSource.manager.findOne(Update, {
      where: { id: updateId, instanceId },
      relations: { run: true },
    });
    if (!update) throw new NotFoundException('Update not found');
    return {
      ...toUpdateDto(update, update.run),
      log: update.run.log.slice(logOffset),
      logLength: update.run.log.length,
    };
  }

  /** The instance's latest update, and its latest successful one. */
  async latest(instance: Instance) {
    const latest = await this.dataSource.manager.findOne(Update, {
      where: { instanceId: instance.id },
      relations: { run: true },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    const current =
      instance.currentUpdateId === null
        ? null
        : latest?.id === instance.currentUpdateId
          ? latest
          : await this.dataSource.manager.findOne(Update, {
              where: { id: instance.currentUpdateId },
              relations: { run: true },
            });
    return {
      latestUpdate: latest && toUpdateDto(latest, latest.run),
      currentUpdate: current && toUpdateDto(current, current.run),
    };
  }

  /**
   * A push webhook for one repository. Its signature is checked first,
   * against that repository's secret, before anything of the request is read.
   * A push to its branch with Update on push on sets its target to the pushed
   * commit and queues an update that moves only it, or joins a push update of
   * the instance still waiting in the queue.
   */
  async handleWebhook(
    repositoryId: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer | undefined,
    body: unknown,
  ): Promise<WebhookResultDto> {
    const repository = INSTANCE_ID.test(repositoryId)
      ? await this.dataSource.manager.findOneBy(Repository, {
          id: repositoryId,
        })
      : null;
    const verified =
      repository !== null &&
      rawBody !== undefined &&
      verifySignature(
        headers,
        rawBody,
        this.secrets.decrypt(repository.webhookSecret),
      );
    if (!repository || !verified)
      throw new UnauthorizedException('The webhook signature is not valid');

    const event = readWebhook(headers, body);
    if (
      event.kind !== 'push' ||
      event.branch !== repository.branch ||
      !repository.updateOnPush
    )
      return { updateId: null };

    const queued = await this.dataSource.transaction(async (manager) => {
      const instance = await manager.findOne(Instance, {
        where: { id: repository.instanceId },
        lock: { mode: 'pessimistic_write' },
      });
      // Detached or branch changed since it was read: the push is not for it any more.
      const current = await manager.findOneBy(Repository, {
        id: repository.id,
      });
      if (
        !instance ||
        !current ||
        instance.status === 'removing' ||
        current.branch !== event.branch ||
        !current.updateOnPush
      )
        return null;
      await manager.update(
        Repository,
        { id: repository.id },
        { target: event.commit },
      );
      if (!(await this.follows(manager, instance))) return null;
      const [waiting] = (await manager.query(
        `SELECT u.id FROM updates u JOIN runs r ON r.id = u.run_id
         WHERE u.instance_id = $1 AND u.trigger = 'push' AND r.status = 'queued'
         ORDER BY u.created_at DESC LIMIT 1`,
        [instance.id],
      )) as { id: string }[];
      if (waiting) return { joined: waiting.id };
      return this.insert(manager, instance, {
        trigger: 'push',
        upgrade: 'none',
        database: 'keep',
        userId: null,
      });
    });
    if (!queued) return { updateId: null };
    if ('joined' in queued) return { updateId: queued.joined };
    const name = repositoryName(repository.url);
    const commit = event.commit.slice(0, 7);
    await this.announce(
      queued,
      `push to ${name}${event.message ? `, ${event.message}` : ''} (${commit})`,
    );
    return { updateId: queued.update.id };
  }

  /** Queues the removal of an instance already marked `removing`. */
  async announceRemoval(instance: Instance, runId: string, userId: string) {
    const job: InstanceRemoveJob = { instanceId: instance.id, runId };
    await this.enqueue(INSTANCE_REMOVE, job, runId);
    await this.activity.record({
      teamId: instance.teamId,
      kind: 'instance.removal_queued',
      message: `Removal of ${instance.name} queued`,
      link: instanceLink(instance.teamId, instance.id),
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId: userId,
    });
  }

  /** The team's instance; 404 for another team's. */
  async find(teamId: string, instanceId: string) {
    const instance = INSTANCE_ID.test(instanceId)
      ? await this.dataSource.manager.findOneBy(Instance, {
          id: instanceId,
          teamId,
        })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    return instance;
  }

  private async enqueue(
    name: string,
    data: InstanceUpdateJob | InstanceRemoveJob,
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
      // The run is over: a creation's admin password is never needed now.
      await this.dataSource.query(
        'UPDATE updates SET admin_password = NULL WHERE run_id = $1',
        [runId],
      );
      throw new ServiceUnavailableException(
        'Could not queue the job. Try again.',
      );
    }
  }
}
