import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, In, IsNull, Not } from 'typeorm';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { METRICS_COLLECT, METRICS_PRUNE } from '../jobs.js';
import { serverTarget } from '../ssh/server-target.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { Metric } from './metric.entity.js';
import { METRICS_COMMAND, parseMetrics } from './parse.js';

const KEEP_DAYS = 7;

@Injectable()
export class MetricsCollector implements OnApplicationBootstrap {
  private readonly logger = new Logger(MetricsCollector.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly ssh: SshExec,
    private readonly secrets: SecretBox,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly alerts: AlertsService,
  ) {}

  /** Schedules collection every minute and pruning daily (idempotent). */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'metrics-collect',
      { every: 60_000 },
      { name: METRICS_COLLECT },
    );
    await this.queue.upsertJobScheduler(
      'metrics-prune',
      { every: 24 * 60 * 60_000 },
      { name: METRICS_PRUNE },
    );
  }

  /** One reading from every server that is ready, or was until it stopped answering. */
  async collectAll(): Promise<void> {
    const servers = await this.dataSource.manager.find(Server, {
      where: { status: In(['ready', 'unreachable']), hostKey: Not(IsNull()) },
    });
    await Promise.all(servers.map((server) => this.collect(server)));
  }

  async collect(server: Server): Promise<void> {
    const at = new Date();
    let output: string | null = null;
    try {
      const result = await this.ssh.run(
        serverTarget(server, this.secrets),
        METRICS_COMMAND,
        { timeoutMs: 20_000 },
      );
      if (result.exitCode === 0) output = result.stdout;
      else
        this.logger.warn(
          `Metrics from ${server.host}: exit ${result.exitCode}: ${result.stderr.trim().slice(0, 200)}`,
        );
    } catch (error) {
      this.logger.warn(
        `Metrics from ${server.host}: ${(error as Error).message}`,
      );
    }

    // Only ready and unreachable switch: other states belong to runs.
    const status = output === null ? 'unreachable' : 'ready';
    const [, changed]: [unknown[], number] = await this.dataSource.query(
      `UPDATE servers SET status = $2 WHERE id = $1 AND status IN ('ready', 'unreachable') AND status <> $2 RETURNING id`,
      [server.id, status],
    );
    if (changed) await this.alerts.reachability(server.id, output !== null);
    if (output === null) return;

    const reading = parseMetrics(output);
    await this.dataSource.manager.insert(Metric, [
      {
        serverId: server.id,
        instanceId: null,
        at,
        load1: reading.load1,
        memoryUsed: String(reading.memoryUsed),
        memoryTotal: String(reading.memoryTotal),
        diskUsed: String(reading.diskUsed),
        diskTotal: String(reading.diskTotal),
        cpuCount: reading.cpuCount,
      },
      ...reading.instances.map((i) => ({
        serverId: server.id,
        instanceId: i.id,
        at,
        memoryUsed: i.memory === null ? null : String(i.memory),
        cpuSeconds: i.cpuSeconds,
      })),
    ]);
    await this.alerts.evaluateUsage(server.id);
  }

  async prune(): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM metrics WHERE at < now() - make_interval(days => $1)`,
      [KEEP_DAYS],
    );
  }
}
