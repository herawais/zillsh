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
import {
  ClusterClient,
  type ClusterConnection,
} from '../cluster/cluster-client.js';
import { INSTANCE, PART } from '../cluster/instance-objects.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { METRICS_COLLECT, METRICS_PRUNE } from '../jobs.js';
import { serverTarget } from '../ssh/server-target.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { Metric } from './metric.entity.js';
import { METRICS_COMMAND, parseMetrics } from './parse.js';
import { nextCpuSeconds, type PodMetrics, readingsOf } from './pod-metrics.js';

const KEEP_DAYS = 7;
/** Minutes in a row without an answer before the cluster counts as unreachable. */
const UNANSWERED = 2;

@Injectable()
export class MetricsCollector implements OnApplicationBootstrap {
  private readonly logger = new Logger(MetricsCollector.name);
  private unanswered = 0;

  constructor(
    private readonly dataSource: DataSource,
    private readonly ssh: SshExec,
    private readonly secrets: SecretBox,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly alerts: AlertsService,
    private readonly clusters: ClusterClient,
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
      where: [
        {
          kind: 'ssh',
          status: In(['ready', 'unreachable']),
          hostKey: Not(IsNull()),
        },
        { kind: 'cluster', status: In(['ready', 'unreachable']) },
      ],
    });
    await Promise.all(
      servers.map((server) =>
        server.kind === 'cluster'
          ? this.collectCluster(server)
          : this.collect(server),
      ),
    );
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

    await this.answered(server.id, output !== null);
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

  /**
   * The cluster (T-140): whether Kubernetes answers, and what metrics.k8s.io
   * says of each instance's Odoo pods. It has no load, memory or disk of its
   * own. Without metrics-server there are no readings, rather than zeros, and
   * its facts say so.
   */
  async collectCluster(server: Server): Promise<void> {
    let cluster: ClusterConnection;
    try {
      cluster = this.clusters.connect();
      await cluster.version();
    } catch (error) {
      this.logger.warn(
        `Cluster ${server.name} did not answer: ${(error as Error).message}`,
      );
      // One slow answer is no alarm. Zillsh has one cluster at most, and
      // after a restart this only counts again.
      this.unanswered++;
      if (this.unanswered >= UNANSWERED) await this.answered(server.id, false);
      return;
    }
    this.unanswered = 0;
    await this.answered(server.id, true);

    let pods: PodMetrics[] | null = null;
    let why = '';
    try {
      pods = await cluster.list<PodMetrics>(
        'metrics.k8s.io/v1beta1',
        'PodMetrics',
        `${INSTANCE},${PART}=odoo`,
      );
    } catch (error) {
      why = (error as Error).message;
    }
    // Changes only when it is news, so the log says it once.
    const [, changed]: [unknown[], number] = await this.dataSource.query(
      `UPDATE servers SET facts = coalesce(facts, '{}') || jsonb_build_object('metrics', $2::boolean)
       WHERE id = $1 AND facts->'metrics' IS DISTINCT FROM to_jsonb($2::boolean) RETURNING id`,
      [server.id, pods !== null],
    );
    if (changed)
      if (pods) this.logger.log(`Cluster ${server.name} gives CPU and memory`);
      else
        this.logger.warn(
          `CPU and memory of the instances in cluster ${server.name} are unavailable: ${why}. They need metrics-server`,
        );
    if (!pods) return;

    const readings = readingsOf(pods);
    const known: { id: string; at: Date | null; cpu_seconds: number }[] =
      await this.dataSource.query(
        `SELECT i.id, m.at, m.cpu_seconds FROM instances i
         LEFT JOIN LATERAL (
           SELECT at, cpu_seconds FROM metrics
           WHERE server_id = i.server_id AND instance_id = i.id AND cpu_seconds IS NOT NULL
           ORDER BY at DESC LIMIT 1) m ON true
         WHERE i.server_id = $1 AND i.id = ANY($2)`,
        [server.id, [...readings.keys()]],
      );
    const rows = known.flatMap(({ id, at, cpu_seconds }) => {
      const reading = readings.get(id)!;
      const cpuSeconds = nextCpuSeconds(
        at && { at, cpuSeconds: cpu_seconds },
        reading,
      );
      return cpuSeconds === null
        ? []
        : {
            serverId: server.id,
            instanceId: id,
            at: reading.at,
            memoryUsed: String(Math.round(reading.memory)),
            cpuSeconds,
          };
    });
    await this.dataSource.manager.insert(Metric, rows);
  }

  /** Marks a server that answers `ready`, and one that doesn't `unreachable`, with their alert. */
  private async answered(serverId: string, ok: boolean): Promise<void> {
    // Only ready and unreachable switch: other states belong to runs.
    const [, changed]: [unknown[], number] = await this.dataSource.query(
      `UPDATE servers SET status = $2 WHERE id = $1 AND status IN ('ready', 'unreachable') AND status <> $2 RETURNING id`,
      [serverId, ok ? 'ready' : 'unreachable'],
    );
    if (changed) await this.alerts.reachability(serverId, ok);
  }

  async prune(): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM metrics WHERE at < now() - make_interval(days => $1)`,
      [KEEP_DAYS],
    );
  }
}
