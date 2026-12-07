import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ENGINE_QUEUE } from '../engine.module.js';
import {
  NOTIFICATION_DELIVER,
  type NotificationDeliverJob,
  METRICS_COLLECT,
  METRICS_PRUNE,
  SERVER_BOOTSTRAP,
  type ServerBootstrapJob,
} from '../jobs.js';
import { NotificationDelivery } from '../../modules/monitoring/delivery.js';
import { MetricsCollector } from '../metrics/metrics-collector.js';
import { ServerBootstrap } from './server-bootstrap.js';

// One processor for the queue, dispatching by job name: BullMQ gives every
// processor of a queue every job, so a second processor would steal jobs.
@Processor(ENGINE_QUEUE, { concurrency: 4 })
export class EngineProcessor extends WorkerHost {
  private readonly logger = new Logger(EngineProcessor.name);

  constructor(
    private readonly serverBootstrap: ServerBootstrap,
    private readonly metrics: MetricsCollector,
    private readonly delivery: NotificationDelivery,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case SERVER_BOOTSTRAP:
        return this.serverBootstrap.run(job.data as ServerBootstrapJob);
      case METRICS_COLLECT:
        return this.metrics.collectAll();
      case METRICS_PRUNE:
        return this.metrics.prune();
      case NOTIFICATION_DELIVER:
        // Throws when the webhook fails, so BullMQ retries it.
        return this.delivery.deliver(
          (job.data as NotificationDeliverJob).notificationId,
        );
      default:
        this.logger.error(`Unknown job "${job.name}" (${job.id}), skipped`);
    }
  }
}
