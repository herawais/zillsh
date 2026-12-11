import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { DelayedError, type Job } from 'bullmq';
import { DataSource } from 'typeorm';
import { ENGINE_QUEUE } from '../engine.module.js';
import {
  BACKUP_SCHEDULE,
  INSTANCE_BACKUP,
  INSTANCE_CONFIGURE,
  INSTANCE_REMOVE,
  INSTANCE_RESTART,
  INSTANCE_RESTORE,
  INSTANCE_UPDATE,
  type InstanceBackupJob,
  type InstanceConfigureJob,
  type InstanceRemoveJob,
  type InstanceRestartJob,
  type InstanceRestoreJob,
  type InstanceUpdateJob,
  METRICS_COLLECT,
  METRICS_PRUNE,
  NOTIFICATION_DELIVER,
  type NotificationDeliverJob,
  SERVER_BOOTSTRAP,
  type ServerBootstrapJob,
} from '../jobs.js';
import { ActivityService } from '../../modules/activity/activity.service.js';
import { NotificationDelivery } from '../../modules/monitoring/delivery.js';
import { MetricsCollector } from '../metrics/metrics-collector.js';
import {
  BackupSchedule,
  InstanceBackup,
  InstanceRestore,
} from './backup-jobs.js';
import { InstanceConfigure } from './instance-configure.js';
import { InstanceRemove, InstanceUpdate } from './instance-jobs.js';
import { ServerBootstrap } from './server-bootstrap.js';

const RETRY_BUSY_MS = 5_000;

// One processor for the queue, dispatching by job name: BullMQ gives every
// processor of a queue every job, so a second processor would steal jobs.
@Processor(ENGINE_QUEUE, { concurrency: 4 })
export class EngineProcessor extends WorkerHost {
  private readonly logger = new Logger(EngineProcessor.name);
  // ponytail: in this process's memory. Zillsh runs one engine process; with
  // several, take a Postgres advisory lock per server instead.
  private readonly busyServers = new Set<string>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly serverBootstrap: ServerBootstrap,
    private readonly instanceUpdate: InstanceUpdate,
    private readonly instanceRemove: InstanceRemove,
    private readonly instanceConfigure: InstanceConfigure,
    private readonly metrics: MetricsCollector,
    private readonly delivery: NotificationDelivery,
    private readonly instanceBackup: InstanceBackup,
    private readonly instanceRestore: InstanceRestore,
    private readonly backupSchedule: BackupSchedule,
    private readonly activity: ActivityService,
  ) {
    super();
  }

  async process(job: Job, token?: string): Promise<void> {
    const runId = (job.data as { runId?: string }).runId;
    // Jobs without a run (metrics, notifications) touch no server's playbooks.
    if (!runId) return this.dispatch(job);
    const [run] = runId
      ? ((await this.dataSource.query(
          'SELECT server_id FROM runs WHERE id = $1',
          [runId],
        )) as {
          server_id: string;
        }[])
      : [];
    if (!run) return; // its run is gone: nothing to do

    // One run at a time per server: a busy server's job waits and retries,
    // without failing and without holding up other servers.
    if (this.busyServers.has(run.server_id)) {
      await job.moveToDelayed(Date.now() + RETRY_BUSY_MS, token);
      throw new DelayedError();
    }
    this.busyServers.add(run.server_id);
    try {
      await this.dispatch(job);
    } finally {
      this.busyServers.delete(run.server_id);
    }
  }

  private dispatch(job: Job): Promise<void> {
    switch (job.name) {
      case SERVER_BOOTSTRAP:
        return this.serverBootstrap.run(job.data as ServerBootstrapJob);
      case INSTANCE_UPDATE:
        return this.instanceUpdate.run(job.data as InstanceUpdateJob);
      case INSTANCE_REMOVE:
        return this.instanceRemove.run(job.data as InstanceRemoveJob);
      case INSTANCE_CONFIGURE:
        return this.instanceConfigure.run(job.data as InstanceConfigureJob);
      case INSTANCE_RESTART:
        return this.instanceConfigure.restart(job.data as InstanceRestartJob);
      case INSTANCE_BACKUP:
        return this.instanceBackup.run(job.data as InstanceBackupJob);
      case INSTANCE_RESTORE:
        return this.instanceRestore.run(job.data as InstanceRestoreJob);
      case BACKUP_SCHEDULE:
        return this.backupSchedule.queueDue().then(() => undefined);
      case METRICS_COLLECT:
        return this.metrics.collectAll();
      case METRICS_PRUNE:
        // The daily clean-up: metrics after 7 days, activity after 90.
        return this.metrics
          .prune()
          .then(() => this.activity.prune())
          .then(() => undefined);
      case NOTIFICATION_DELIVER:
        // Throws when the destination fails, so BullMQ retries it; the
        // final attempt's failure is recorded on the destination.
        return this.delivery.deliver(
          job.data as NotificationDeliverJob,
          job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
        );
      default:
        this.logger.error(`Unknown job "${job.name}" (${job.id}), skipped`);
        return Promise.resolve();
    }
  }
}
