import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { DelayedError, type Job } from 'bullmq';
import { DataSource } from 'typeorm';
import { ENGINE_QUEUE } from '../engine.module.js';
import {
  BACKUP_EXPORT,
  BACKUP_FOLDER,
  BACKUP_SCHEDULE,
  type BackupExportJob,
  type BackupFolderJob,
  CERTIFICATES_PROBE,
  CLUSTER_CHECK,
  type ClusterCheckJob,
  INSTANCE_BACKUP,
  INSTANCE_CONFIGURE,
  INSTANCE_DOMAINS,
  INSTANCE_REMOVE,
  INSTANCE_RESTART,
  INSTANCE_RESTORE,
  INSTANCE_START,
  INSTANCE_STOP,
  INSTANCE_UPDATE,
  type InstanceBackupJob,
  type InstanceConfigureJob,
  type InstanceDomainsJob,
  type InstanceRemoveJob,
  type InstanceRestartJob,
  type InstanceRestoreJob,
  type InstanceStopStartJob,
  type InstanceUpdateJob,
  METRICS_COLLECT,
  METRICS_PRUNE,
  NOTIFICATION_DELIVER,
  type NotificationDeliverJob,
  SERVER_BOOTSTRAP,
  SERVER_CREATE,
  type ServerBootstrapJob,
  type ServerCreateJob,
  SIZES_COLLECT,
} from '../jobs.js';
import { ActivityService } from '../../modules/activity/activity.service.js';
import { NotificationDelivery } from '../../modules/monitoring/delivery.js';
import {
  ClusterInstances,
  INSTANCE_OF_RUN,
} from '../cluster/cluster-instances.js';
import { MetricsCollector } from '../metrics/metrics-collector.js';
import { SizesCollector } from '../metrics/sizes-collector.js';
import {
  BackupExport,
  BackupSchedule,
  InstanceBackup,
  InstanceRestore,
} from './backup-jobs.js';
import { BackupFolder } from './backup-folder.js';
import { ClusterCheck } from './cluster-check.js';
import { InstanceConfigure } from './instance-configure.js';
import { InstanceDomains } from './instance-domains.js';
import { InstanceRemove, InstanceUpdate } from './instance-jobs.js';
import { InstanceStopStart } from './instance-stop-start.js';
import { jobOfRun } from './run-job.js';
import { ServerBootstrap } from './server-bootstrap.js';
import { ServerCreate } from './server-create.js';

const RETRY_BUSY_MS = 5_000;
/** The jobs that have no run: the schedules, and a notification's delivery. */
const WITHOUT_RUN = new Set([
  CERTIFICATES_PROBE,
  BACKUP_SCHEDULE,
  METRICS_COLLECT,
  METRICS_PRUNE,
  SIZES_COLLECT,
  NOTIFICATION_DELIVER,
]);
const NOT_STARTED =
  'Zillsh: this run did not start: what it was queued for is gone.\n';

// One processor for the queue, dispatching by job name: BullMQ gives every
// processor of a queue every job, so a second processor would steal jobs.
@Processor(ENGINE_QUEUE, { concurrency: 4 })
export class EngineProcessor extends WorkerHost {
  private readonly logger = new Logger(EngineProcessor.name);
  // ponytail: in this process's memory. Zillsh runs one engine process; with
  // several, take a Postgres advisory lock per server or instance instead.
  private readonly busy = new Set<string>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly serverBootstrap: ServerBootstrap,
    private readonly instanceUpdate: InstanceUpdate,
    private readonly instanceRemove: InstanceRemove,
    private readonly instanceConfigure: InstanceConfigure,
    private readonly instanceDomains: InstanceDomains,
    private readonly metrics: MetricsCollector,
    private readonly delivery: NotificationDelivery,
    private readonly instanceBackup: InstanceBackup,
    private readonly instanceRestore: InstanceRestore,
    private readonly backupSchedule: BackupSchedule,
    private readonly activity: ActivityService,
    private readonly stopStart: InstanceStopStart,
    private readonly sizes: SizesCollector,
    private readonly backupFolder: BackupFolder,
    private readonly serverCreate: ServerCreate,
    private readonly backupExport: BackupExport,
    private readonly clusterCheck: ClusterCheck,
    private readonly clusters: ClusterInstances,
  ) {
    super();
  }

  async process(job: Job, token?: string): Promise<void> {
    const runId = (job.data as { runId?: string }).runId;
    // Jobs without a run (metrics, notifications) touch no server's playbooks.
    if (!runId) {
      if (WITHOUT_RUN.has(job.name)) return this.dispatch(job);
      this.logger.error(`Job "${job.name}" (${job.id}) has no run, skipped`);
      return;
    }
    // One run at a time per server, or in the cluster per instance (decision
    // 0017, point 16): a busy one's job waits and retries, without failing
    // and without holding up others.
    const [run] = (await this.dataSource.query(
      `SELECT CASE WHEN s.kind = 'cluster' THEN ${INSTANCE_OF_RUN} END AS instance_id,
              CASE WHEN s.kind = 'cluster' THEN (
                SELECT u.copy_from_id FROM updates u
                WHERE u.run_id = r.id AND u.database = 'copy') END AS source_id,
              r.server_id
       FROM runs r JOIN servers s ON s.id = r.server_id WHERE r.id = $1`,
      [runId],
    )) as {
      instance_id: string | null;
      source_id: string | null;
      server_id: string;
    }[];
    if (!run) return; // its run is gone: nothing to do
    // A copy in the cluster also holds up its source's runs, and waits for
    // them. Both are taken at once or neither is, so two never wait for each other.
    const keys = [run.instance_id ?? run.server_id];
    if (run.source_id) keys.push(run.source_id);
    if (
      keys.some(
        (key) => this.busy.has(key) || this.clusters.recovering.has(key),
      )
    ) {
      await job.moveToDelayed(Date.now() + RETRY_BUSY_MS, token);
      throw new DelayedError();
    }
    for (const key of keys) this.busy.add(key);
    try {
      // The queue says when a run starts; Zillsh's records say what it does
      // (run-job.ts). What else the job carries, its options, stays.
      const own = await jobOfRun(this.dataSource, runId);
      if (!own) {
        // Still queued, it would wait for good, and count as running.
        await this.dataSource.query(
          `UPDATE runs SET status = 'failed', finished_at = now(), log = log || $2
           WHERE id = $1 AND status = 'queued'`,
          [runId, NOT_STARTED],
        );
        return;
      }
      const data = job.data as Record<string, unknown>;
      if (
        job.name !== own.name ||
        Object.entries(own.data).some(([key, value]) => data[key] !== value)
      )
        this.logger.warn(
          `Job ${job.id} (${job.name}) is not what run ${runId} was queued for: carried out as ${own.name}`,
        );
      await this.dispatch({
        id: job.id,
        attemptsMade: job.attemptsMade,
        opts: job.opts,
        name: own.name,
        data: { ...data, ...own.data },
      });
    } finally {
      for (const key of keys) this.busy.delete(key);
    }
  }

  private dispatch(
    job: Pick<Job, 'id' | 'name' | 'data' | 'attemptsMade' | 'opts'>,
  ): Promise<void> {
    switch (job.name) {
      case SERVER_BOOTSTRAP:
        return this.serverBootstrap.run(job.data as ServerBootstrapJob);
      case SERVER_CREATE:
        return this.serverCreate.run(job.data as ServerCreateJob);
      case CLUSTER_CHECK:
        return this.clusterCheck.run(job.data as ClusterCheckJob);
      case INSTANCE_UPDATE:
        return this.instanceUpdate.run(job.data as InstanceUpdateJob);
      case INSTANCE_REMOVE:
        return this.instanceRemove.run(job.data as InstanceRemoveJob);
      case INSTANCE_CONFIGURE:
        return this.instanceConfigure.run(job.data as InstanceConfigureJob);
      case INSTANCE_RESTART:
        return this.instanceConfigure.restart(job.data as InstanceRestartJob);
      case INSTANCE_STOP:
        return this.stopStart.stop(job.data as InstanceStopStartJob);
      case INSTANCE_START:
        return this.stopStart.start(job.data as InstanceStopStartJob);
      case INSTANCE_DOMAINS:
        return this.instanceDomains.run(job.data as InstanceDomainsJob);
      case CERTIFICATES_PROBE:
        return this.instanceDomains.probe();
      case INSTANCE_BACKUP:
        return this.instanceBackup.run(job.data as InstanceBackupJob);
      case INSTANCE_RESTORE:
        return this.instanceRestore.run(job.data as InstanceRestoreJob);
      case BACKUP_EXPORT:
        return this.backupExport.run(job.data as BackupExportJob);
      case BACKUP_FOLDER:
        return this.backupFolder.run(job.data as BackupFolderJob);
      case BACKUP_SCHEDULE:
        return this.backupSchedule.queueDue().then(() => undefined);
      case METRICS_COLLECT:
        return Promise.all([
          this.metrics.collectAll(),
          this.instanceDomains.noticeIssued(),
        ]).then(() => undefined);
      case METRICS_PRUNE:
        // The daily clean-up: metrics after 7 days, activity after 90.
        return this.metrics
          .prune()
          .then(() => this.activity.prune())
          .then(() => undefined);
      case SIZES_COLLECT:
        return this.sizes.collectAll();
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
