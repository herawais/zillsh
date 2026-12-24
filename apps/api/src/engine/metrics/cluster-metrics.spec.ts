import { Logger } from '@nestjs/common';
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { resetDatabase } from '../../../test/app.js';
import { loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { MonitoringModule } from '../../modules/monitoring/monitoring.module.js';
import { SecretsModule } from '../../modules/secrets/secrets.module.js';
import { ClusterClient, ClusterError } from '../cluster/cluster-client.js';
import { EngineModule } from '../engine.module.js';
import { MetricsCollector } from './metrics-collector.js';
import type { PodMetrics } from './pod-metrics.js';

// The cluster's minutes, with a stand-in for Kubernetes: needs no cluster.
// cluster-tools.spec.ts reads the real one.
describe('metrics of the cluster', () => {
  let moduleRef: TestingModule;
  let db: DataSource;
  let collector: MetricsCollector;
  let serverId: string;
  let answers = true;
  let metrics: PodMetrics[] | ClusterError = [];
  const warned: string[] = [];

  const sql = (query: string, params: unknown[] = []) =>
    db.query(query, params) as Promise<Record<string, unknown>[]>;
  const status = async () =>
    (await sql('SELECT status FROM servers'))[0].status;
  const notified = async () =>
    (await sql('SELECT kind FROM notifications ORDER BY created_at')).map(
      ({ kind }) => kind,
    );
  const pod = (id: string, at: Date, cpu: string): PodMetrics => ({
    metadata: { name: `zill-${id}-odoo-1`, labels: { 'zillsh/instance': id } },
    timestamp: at.toISOString(),
    containers: [{ name: 'odoo', usage: { cpu, memory: '100Mi' } }],
  });

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((message) => {
      warned.push(String(message));
    });
    moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRootAsync({
          useFactory: () => databaseOptions(loadConfig().databaseUrl),
        }),
        EngineModule,
        SecretsModule,
        MonitoringModule,
      ],
      providers: [MetricsCollector],
    })
      .overrideProvider(ClusterClient)
      .useValue({
        connect: () => ({
          version: () =>
            answers
              ? Promise.resolve('v1.37.4')
              : Promise.reject(new ClusterError("Kubernetes can't be reached")),
          list: () =>
            metrics instanceof ClusterError
              ? Promise.reject(metrics)
              : Promise.resolve(metrics),
        }),
      })
      .compile();
    db = moduleRef.get(DataSource);
    collector = moduleRef.get(MetricsCollector);
    await resetDatabase(db);
    const [{ id: teamId }] = await sql(
      `INSERT INTO teams (name) VALUES ('Ops') RETURNING id`,
    );
    [{ id: serverId }] = (await sql(
      `INSERT INTO servers (team_id, name, kind, status) VALUES ($1, 'K8s', 'cluster', 'ready') RETURNING id`,
      [teamId],
    )) as { id: string }[];
    await sql(
      `INSERT INTO instances (id, team_id, server_id, name, odoo_version, hostname, volume_gb, status)
       VALUES ('c1u5t3r7', $1, $2, 'shop', '17.0', 'shop.zill.test', 10, 'running')`,
      [teamId, serverId],
    );
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await moduleRef.close();
  });

  it('are what the charts read, each reading once, of Zillsh’s instances', async () => {
    const start = Date.now() - 10 * 60_000;
    const minute = (n: number) => new Date(start + n * 60_000);
    for (const [n, cpu] of [
      [0, '900m'],
      [1, '250m'],
      [1, '250m'], // metrics-server has read nothing new
      [2, '500m'],
    ] as const) {
      metrics = [
        pod('c1u5t3r7', minute(n), cpu),
        pod('notours1', minute(n), cpu),
      ];
      await collector.collectAll();
    }
    const rows = await sql(
      'SELECT instance_id, at, memory_used, cpu_seconds, load1, cpu_count FROM metrics ORDER BY at',
    );
    expect(rows).toEqual(
      [0, 15, 45].map((seconds, n) => ({
        instance_id: 'c1u5t3r7',
        at: minute(n),
        memory_used: String(100 * 1024 ** 2),
        cpu_seconds: seconds,
        load1: null,
        cpu_count: null,
      })),
    );
  });

  it('are missing without metrics-server, not zero, and the log says it once', async () => {
    await sql('DELETE FROM metrics');
    warned.length = 0;
    metrics = new ClusterError('This cluster has no PodMetrics', 404, true);
    for (let i = 0; i < 3; i++) await collector.collectAll();
    expect(await sql('SELECT 1 FROM metrics')).toEqual([]);
    expect(warned).toEqual([
      'CPU and memory of the instances in cluster K8s are unavailable: This cluster has no PodMetrics. They need metrics-server',
    ]);
    const facts = async () => (await sql('SELECT facts FROM servers'))[0].facts;
    expect(await facts()).toEqual({ metrics: false });
    expect(await status()).toBe('ready');
    expect(await notified()).toEqual([]);
    metrics = [];
    await collector.collectAll();
    expect(await facts()).toEqual({ metrics: true });
  });

  it('one slow answer is no alarm; two are one alert, resolved by an answer', async () => {
    answers = false;
    await collector.collectAll();
    expect(await status()).toBe('ready');
    answers = true;
    await collector.collectAll();
    answers = false;
    await collector.collectAll();
    expect(await status()).toBe('ready');
    expect(await notified()).toEqual([]);
    for (let i = 0; i < 3; i++) await collector.collectAll();
    expect(await status()).toBe('unreachable');
    expect(await notified()).toEqual(['server_unreachable']);
    answers = true;
    for (let i = 0; i < 2; i++) await collector.collectAll();
    expect(await status()).toBe('ready');
    expect(await notified()).toEqual([
      'server_unreachable',
      'unreachable_resolved',
    ]);
    // A check that runs, or failed, has its own status.
    await sql(`UPDATE servers SET status = 'failed' WHERE id = $1`, [serverId]);
    await collector.collectAll();
    expect(await status()).toBe('failed');
  });
});
