import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager } from 'typeorm';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  INSTANCE_CONFIGURE,
  type InstanceConfigureJob,
} from '../../engine/jobs.js';
import { ActivityService } from '../activity/activity.service.js';
import { Run } from '../servers/entities.js';
import type { Role } from '../teams/roles.js';
import type { InstanceSettingsDto, InstanceSettingsInput } from './dto.js';
import { Instance } from './entities.js';
import {
  catchesMail,
  describeError,
  sameSettings,
  settingsErrors,
} from './instance-settings.js';

const INSTANCE_ID = /^[a-z0-9]{8}$/;

const toDto = (instance: Instance): InstanceSettingsDto => ({
  odooOptions: instance.odooOptions,
  pythonPackages: instance.pythonPackages,
  requirements: instance.requirements,
  pending:
    instance.pendingSettings && instance.settingsRunId
      ? {
          odooOptions: instance.pendingSettings.odooOptions,
          pythonPackages: instance.pendingSettings.pythonPackages,
          runId: instance.settingsRunId,
        }
      : null,
  lastRun: instance.settingsRun
    ? {
        id: instance.settingsRun.id,
        status: instance.settingsRun.status,
        finishedAt: instance.settingsRun.finishedAt,
      }
    : null,
});

/** An instance's Odoo options and extra Python packages, and the runs that apply them (T-061). */
@Injectable()
export class InstanceSettingsService {
  constructor(
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly dataSource: DataSource,
    private readonly activity: ActivityService,
  ) {}

  async get(teamId: string, instanceId: string): Promise<InstanceSettingsDto> {
    return toDto(await this.find(teamId, instanceId));
  }

  /**
   * Stores new settings as pending and queues the run that applies them.
   * `queued` is false when nothing changed: no run then.
   */
  async update(
    teamId: string,
    instanceId: string,
    input: InstanceSettingsInput,
    actor: { userId: string; role: Role },
  ): Promise<{ queued: boolean; settings: InstanceSettingsDto }> {
    const runId = await this.dataSource.transaction(async (manager) => {
      const instance = await this.find(teamId, instanceId, manager, true);
      const { stage } = instance.branch;
      if (stage === 'production' && actor.role !== 'owner')
        throw new ForbiddenException(
          'Only owners change the settings of a production instance',
        );
      if (instance.pendingSettings)
        throw new ConflictException(
          'A settings change is being applied to this instance. Wait for it to finish',
        );
      if (instance.status === 'removing')
        throw new ConflictException('This instance is being removed');
      if (!instance.currentBuildId)
        throw new ConflictException(
          'Deploy this instance before changing its settings',
        );
      const errors = settingsErrors(input, {
        mailCatcher: catchesMail(stage),
        applied: instance.odooOptions,
      });
      if (errors.length)
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: errors.map(describeError),
          errors,
        });
      const settings = {
        odooOptions: { ...input.odooOptions },
        pythonPackages: [...input.pythonPackages],
      };
      if (sameSettings(settings, instance)) return null;

      const run = await manager.save(
        manager.create(Run, {
          serverId: instance.serverId,
          playbook: 'instance_configure',
          status: 'queued',
          createdBy: actor.userId,
        }),
      );
      await manager.update(Instance, instance.id, {
        pendingSettings: settings,
        settingsRunId: run.id,
      });
      return run.id;
    });

    if (runId) await this.enqueue(instanceId, runId);
    const instance = await this.find(teamId, instanceId);
    if (runId) {
      const { branch } = instance;
      const { project } = branch;
      await this.activity.record({
        teamId,
        kind: 'settings.queued',
        message: `Settings change for ${branch.name} on ${project.name} queued`,
        link: `/teams/${teamId}/projects/${project.id}/instances/${instance.id}/settings`,
        projectId: project.id,
        branch: branch.name,
        instanceId: instance.id,
        serverId: instance.serverId,
        actorId: actor.userId,
      });
      await this.activity.changed(teamId, { kind: 'instance', id: instanceId });
    }
    return { queued: runId !== null, settings: toDto(instance) };
  }

  private async enqueue(instanceId: string, runId: string) {
    const job: InstanceConfigureJob = { instanceId, runId };
    try {
      await this.queue.add(INSTANCE_CONFIGURE, job, {
        jobId: runId,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever, and the settings stay pending.
      await this.dataSource.transaction(async (manager) => {
        await manager.update(Run, runId, {
          status: 'failed',
          log: 'Could not queue the job. Is Redis running?',
        });
        await manager.update(
          Instance,
          { id: instanceId, settingsRunId: runId },
          { pendingSettings: null },
        );
      });
      throw new ServiceUnavailableException(
        'Could not queue the job. Try again.',
      );
    }
  }

  /** The instance, in the team, with its branch, project and settings run. */
  private async find(
    teamId: string,
    instanceId: string,
    manager: EntityManager = this.dataSource.manager,
    lock = false,
  ): Promise<Instance> {
    const where = { id: instanceId, branch: { project: { teamId } } };
    const relations = { branch: { project: true }, settingsRun: true };
    const instance = INSTANCE_ID.test(instanceId)
      ? await manager.findOne(Instance, { where, relations })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    if (!lock) return instance;
    // Serialises saves of one instance, so two never both queue a run.
    await manager.query('SELECT 1 FROM instances WHERE id = $1 FOR UPDATE', [
      instanceId,
    ]);
    return manager.findOneOrFail(Instance, {
      where: { id: instanceId },
      relations,
    });
  }
}
