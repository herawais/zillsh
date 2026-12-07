import { Processor, WorkerHost, getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Job, Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { ENGINE_QUEUE, EngineModule } from './engine.module.js';

// Needs the compose Redis: run through `dc run --rm dev`.
const id = randomUUID();
let deliver: (job: Job) => void;
const delivered = new Promise<Job>((resolve) => (deliver = resolve));

@Processor(ENGINE_QUEUE)
class TestProcessor extends WorkerHost {
  process(job: Job): Promise<void> {
    if ((job.data as { id?: string }).id === id) deliver(job);
    return Promise.resolve();
  }
}

describe('EngineModule', () => {
  it('delivers a job on the engine queue to a processor', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [EngineModule],
      providers: [TestProcessor],
    }).compile();
    const app = await moduleRef.init();
    try {
      const queue = app.get<Queue>(getQueueToken(ENGINE_QUEUE));
      await queue.add('test', { id });
      const job = await delivered;
      expect(job.queueName).toBe(ENGINE_QUEUE);
      expect(job.data).toEqual({ id });
    } finally {
      await app.close();
    }
  }, 15_000);
});
