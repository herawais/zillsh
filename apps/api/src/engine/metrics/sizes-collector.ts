import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { Instance } from '../../modules/instances/entities.js';
import { databaseOf } from '../../modules/instances/rules.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import { InstancePods } from '../cluster/instance-pods.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SIZES_COLLECT } from '../jobs.js';
import { serverTarget } from '../ssh/server-target.js';
import { SshExec } from '../ssh/ssh-exec.js';
import {
  databaseSizeCommand,
  filestoreSizeCommand,
  noFilestore,
  oldestKeptDay,
  parseBytes,
  podSizeCommands,
  utcDay,
} from './sizes.js';

/**
 * Once a day (T-089): each instance's database and filestore size, read over
 * SSH or in one of its pods, into instance_sizes; then readings past 90 days
 * go. A reading that fails is skipped and logged: the chart has a gap that
 * day, and nobody is notified.
 */
@Injectable()
export class SizesCollector implements OnApplicationBootstrap {
  private readonly logger = new Logger(SizesCollector.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly ssh: SshExec,
    private readonly secrets: SecretBox,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly pods: InstancePods,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'sizes-collect',
      { every: 24 * 60 * 60_000 },
      { name: SIZES_COLLECT },
    );
  }

  /**
   * Every instance with a database that isn't being removed, on a server
   * that is ready or unreachable, one after the other: `du` on a large
   * filestore is slow, and one at a time keeps the servers' disks quiet.
   * One that is stopped in the cluster has no pod to read it in.
   */
  async collectAll(now = new Date()): Promise<void> {
    const rows: { id: string; server_id: string }[] = await this.dataSource
      .query(`SELECT i.id, i.server_id FROM instances i
              JOIN servers s ON s.id = i.server_id
              WHERE i.current_update_id IS NOT NULL AND i.status <> 'removing'
                AND s.status IN ('ready', 'unreachable')
                AND CASE s.kind WHEN 'ssh' THEN s.host_key IS NOT NULL ELSE i.status <> 'stopped' END
              ORDER BY i.server_id, i.id`);
    const servers = new Map<string, Server | null>();
    for (const row of rows) {
      if (!servers.has(row.server_id))
        servers.set(
          row.server_id,
          await this.dataSource.manager.findOneBy(Server, {
            id: row.server_id,
          }),
        );
      const server = servers.get(row.server_id);
      if (server) await this.collect(row.id, server, now);
    }
    await this.prune(now);
  }

  /** One instance's reading, stored for today; false when it failed. */
  async collect(
    instanceId: string,
    server: Server,
    now = new Date(),
  ): Promise<boolean> {
    try {
      const { run, commands } = await this.reader(instanceId, server);
      const database = await run(commands.database);
      const databaseBytes =
        database.exitCode === 0 ? parseBytes(database.stdout) : null;
      if (databaseBytes === null)
        return this.skip(instanceId, 'database', database);
      const filestore = await run(commands.filestore, {
        timeoutMs: 15 * 60_000,
      });
      const filestoreBytes =
        filestore.exitCode === 0
          ? parseBytes(filestore.stdout)
          : noFilestore(filestore.stderr)
            ? 0
            : null;
      if (filestoreBytes === null)
        return this.skip(instanceId, 'filestore', filestore);
      await this.dataSource.query(
        `INSERT INTO instance_sizes (instance_id, day, database_bytes, filestore_bytes, read_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (instance_id, day) DO UPDATE
         SET database_bytes = $3, filestore_bytes = $4, read_at = $5`,
        [instanceId, utcDay(now), databaseBytes, filestoreBytes, now],
      );
      return true;
    } catch (error) {
      // An instance removed meanwhile, ssh that could not start, or no pod.
      this.logger.warn(
        `Sizes of instance ${instanceId} not read: ${(error as Error).message}`,
      );
      return false;
    }
  }

  async prune(now = new Date()): Promise<void> {
    await this.dataSource.query('DELETE FROM instance_sizes WHERE day < $1', [
      oldestKeptDay(now),
    ]);
  }

  /** What reads an instance's sizes where it is. */
  private async reader(instanceId: string, server: Server) {
    if (server.kind === 'cluster') {
      const instance = await this.dataSource.manager.findOneByOrFail(Instance, {
        id: instanceId,
      });
      return {
        run: (command: string[], options?: { timeoutMs: number }) =>
          this.pods.run(instance, command, options),
        commands: podSizeCommands(databaseOf(instance)),
      };
    }
    const target = serverTarget(server, this.secrets);
    return {
      run: (command: string[], options?: { timeoutMs: number }) =>
        this.ssh.run(target, command, options),
      commands: {
        database: databaseSizeCommand(instanceId),
        filestore: filestoreSizeCommand(instanceId),
      },
    };
  }

  private skip(
    instanceId: string,
    part: string,
    result: { exitCode: number | null; stderr: string },
  ) {
    this.logger.warn(
      `Size of instance ${instanceId}'s ${part} not read: exit ${result.exitCode}: ${result.stderr.trim().slice(0, 200)}`,
    );
    return false;
  }
}
