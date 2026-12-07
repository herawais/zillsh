import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SERVER_BOOTSTRAP, type ServerBootstrapJob } from '../jobs.js';
import { ServerBootstrap } from './server-bootstrap.js';

// One processor for the queue, dispatching by job name: BullMQ gives every
// processor of a queue every job, so a second processor would steal jobs.
@Processor(ENGINE_QUEUE, { concurrency: 4 })
export class EngineProcessor extends WorkerHost {
  private readonly logger = new Logger(EngineProcessor.name);

  constructor(private readonly serverBootstrap: ServerBootstrap) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case SERVER_BOOTSTRAP:
        return this.serverBootstrap.run(job.data as ServerBootstrapJob);
      default:
        this.logger.error(`Unknown job "${job.name}" (${job.id}), skipped`);
    }
  }
}
