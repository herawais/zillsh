import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AnsibleRunner } from './ansible/ansible-runner.js';
import { loadConfig } from '../config/config.js';
import { ClusterClient } from './cluster/cluster-client.js';
import { InstancePods } from './cluster/instance-pods.js';
import { MailCatcher } from './cluster/mail-catcher.js';
import { loadEngineConfig } from './engine.config.js';
import { Rclone } from './rclone/rclone.js';
import { ShellSessions } from './ssh/shell-sessions.js';
import { SshExec } from './ssh/ssh-exec.js';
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
    { provide: SshExec, useFactory: () => new SshExec() },
    { provide: ShellSessions, useFactory: () => new ShellSessions() },
    { provide: Rclone, useFactory: () => new Rclone() },
    {
      provide: ClusterClient,
      useFactory: () => new ClusterClient(loadConfig().cluster),
    },
    {
      provide: InstancePods,
      useFactory: (client: ClusterClient) => new InstancePods(client),
      inject: [ClusterClient],
    },
    {
      provide: MailCatcher,
      useFactory: (client: ClusterClient) => new MailCatcher(client),
      inject: [ClusterClient],
    },
  ],
  exports: [
    BullModule,
    AnsibleRunner,
    SshTools,
    SshExec,
    ShellSessions,
    Rclone,
    ClusterClient,
    InstancePods,
    MailCatcher,
  ],
})
export class EngineModule {}
