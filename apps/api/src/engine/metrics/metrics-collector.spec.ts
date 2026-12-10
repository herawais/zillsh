import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { resetDatabase } from '../../../test/app.js';
import { loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { MonitoringModule } from '../../modules/monitoring/monitoring.module.js';
import { SecretsModule } from '../../modules/secrets/secrets.module.js';
import { Server } from '../../modules/servers/entities.js';
import { Team } from '../../modules/teams/entities.js';
import { EngineModule } from '../engine.module.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { Metric } from './metric.entity.js';
import { MetricsCollector } from './metrics-collector.js';

// Uses the compose test server: docker compose -f compose.dev.yml up -d --wait testserver
const env = process.env as Record<string, string>;
const devKey = readFileSync(env.ZILL_TESTSERVER_KEY, 'utf8');
const hostKey = readFileSync(env.ZILL_TESTSERVER_HOST_KEY, 'utf8')
  .split(' ')
  .slice(0, 2)
  .join(' ');

describe('metrics collection', () => {
  let moduleRef: TestingModule;
  let db: DataSource;
  let collector: MetricsCollector;
  let teamId: string;

  const addServer = (host = 'testserver') =>
    db.getRepository(Server).save({
      teamId,
      name: host,
      host,
      port: 22,
      sshUser: 'ubuntu',
      privateKey: moduleRef.get(SecretBox).encrypt(devKey),
      publicKey: 'ssh-ed25519 unused zill',
      hostKey,
      status: 'ready' as const,
    });

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    // No init(): the collector's every-minute schedule must not start in tests.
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
    }).compile();
    db = moduleRef.get(DataSource);
    collector = moduleRef.get(MetricsCollector);
    await resetDatabase(db);
    teamId = (await db.getRepository(Team).save({ name: 'Ops' })).id;

    // A stand-in instance unit, named like Zillsh's: a transient service that just sleeps.
    const target = {
      host: 'testserver',
      port: 22,
      user: 'ubuntu',
      privateKey: devKey,
      hostKey,
    };
    // With Zillsh's template installed (a bootstrapped server), override it for
    // this one instance; without it, start a transient unit of the same name.
    const dropIn = '/etc/systemd/system/zill-odoo@mtest001.service.d';
    const script = [
      'if [ -f /etc/systemd/system/zill-odoo@.service ]; then',
      `sudo mkdir -p ${dropIn}`,
      `printf '%s\\n' '[Service]' 'User=root' 'WorkingDirectory=' 'EnvironmentFile=' 'ReadWritePaths=' 'ExecStart=' 'ExecStart=/usr/bin/sleep 600' | sudo tee ${dropIn}/override.conf >/dev/null`,
      'sudo systemctl daemon-reload && sudo systemctl restart zill-odoo@mtest001.service',
      'else',
      'sudo systemctl stop zill-odoo@mtest001.service 2>/dev/null',
      'sudo systemd-run --unit=zill-odoo@mtest001.service --property=MemoryAccounting=yes sleep 600',
      'fi',
    ].join('\n');
    const started = await moduleRef
      .get(SshExec)
      .run(target, ['sh', '-c', script]);
    expect(started.exitCode).toBe(0);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it('stores one reading for the server and one for each instance unit', async () => {
    const server = await addServer();
    await collector.collect(server);
    const rows = await db.getRepository(Metric).findBy({ serverId: server.id });

    const own = rows.find((r) => r.instanceId === null);
    expect(own?.load1).toBeGreaterThanOrEqual(0);
    expect(Number(own?.memoryTotal)).toBeGreaterThan(Number(own?.memoryUsed));
    expect(Number(own?.diskTotal)).toBeGreaterThan(Number(own?.diskUsed));
    expect(own?.cpuCount).toBeGreaterThanOrEqual(1);

    const unit = rows.find((r) => r.instanceId === 'mtest001');
    expect(unit).toBeDefined();
    expect(Number(unit?.memoryUsed)).toBeGreaterThan(0);
  }, 30_000);

  it('marks a server unreachable, and ready again when it answers', async () => {
    const server = await addServer('unreachable.invalid');
    await collector.collect(server);
    expect(
      (await db.getRepository(Server).findOneByOrFail({ id: server.id }))
        .status,
    ).toBe('unreachable');

    await db.getRepository(Server).update(server.id, { host: 'testserver' });
    await collector.collect(
      await db.getRepository(Server).findOneByOrFail({ id: server.id }),
    );
    expect(
      (await db.getRepository(Server).findOneByOrFail({ id: server.id }))
        .status,
    ).toBe('ready');
  }, 60_000);

  it('collects from ready and unreachable servers only', async () => {
    const busy = await addServer();
    await db.getRepository(Server).update(busy.id, { status: 'bootstrapping' });
    await collector.collectAll();
    expect(await db.getRepository(Metric).countBy({ serverId: busy.id })).toBe(
      0,
    );
    expect(
      (await db.getRepository(Server).findOneByOrFail({ id: busy.id })).status,
    ).toBe('bootstrapping');
  }, 60_000);

  it('deletes readings older than 7 days', async () => {
    const server = await addServer();
    await db.getRepository(Metric).insert([
      {
        serverId: server.id,
        at: new Date(Date.now() - 8 * 24 * 3600_000),
        load1: 1,
      },
      {
        serverId: server.id,
        at: new Date(Date.now() - 6 * 24 * 3600_000),
        load1: 2,
      },
    ]);
    await collector.prune();
    const left = await db.getRepository(Metric).findBy({ serverId: server.id });
    expect(left.map((r) => r.load1)).toEqual([2]);
  });
});
