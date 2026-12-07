import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AnsibleRunner } from './ansible/ansible-runner.js';
import { loadEngineConfig } from './engine.config.js';
import { SshTools } from './ssh/ssh-tools.js';

/** The one BullMQ queue. Job names and payloads will live in jobs.ts. */
export const ENGINE_QUEUE = 'engine';

@Module({
  imports: [
    BullModule.forRootAsync({
      useFactory: () => ({ connection: loadEngineConfig().redis }),
    }),
    BullModule.registerQueue({ name: ENGINE_QUEUE }),
  ],
  providers: [
    {
      provide: AnsibleRunner,
      useFactory: () => new AnsibleRunner(loadEngineConfig()),
    },
    { provide: SshTools, useFactory: () => new SshTools() },
  ],
  exports: [BullModule, AnsibleRunner, SshTools],
})
export class EngineModule {}
