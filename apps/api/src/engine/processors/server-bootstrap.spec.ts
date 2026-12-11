import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { createTestApp, resetDatabase } from '../../../test/app.js';
import { loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import {
  Run,
  Server,
  type ServerStatus,
} from '../../modules/servers/entities.js';
import { Team } from '../../modules/teams/entities.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SERVER_BOOTSTRAP } from '../jobs.js';
import { EngineProcessor } from './engine.processor.js';
import { EngineWorkersModule } from './engine-workers.module.js';
import { ServerBootstrap } from './server-bootstrap.js';
import { StaleRuns } from './stale-runs.js';

// Runs real playbooks against the compose test server. Start it first:
//   docker compose -f compose.dev.yml up -d --wait testserver
// This file turns workers on for itself; the rest of the suite runs without.
const MINUTE = 60_000;
const devKey = readFileSync(process.env.ZILL_TESTSERVER_KEY as string, 'utf8');
const hostKey = readFileSync(
  process.env.ZILL_TESTSERVER_HOST_KEY as string,
  'utf8',
)
  .split(' ')
  .slice(0, 2)
  .join(' ');
const otherHostKey =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';

describe('server bootstrap job', () => {
  let app: INestApplicationContext;
  let db: DataSource;
  let teamId: string;

  const addServer = async (overrides: Partial<Server> = {}) =>
    db.getRepository(Server).save({
      teamId,
      name: 'Test server',
      host: 'testserver',
      port: 22,
      sshUser: 'ubuntu',
      privateKey: app.get(SecretBox).encrypt(devKey),
      publicKey: 'ssh-ed25519 unused zill',
      hostKey,
      status: 'bootstrapping' as ServerStatus,
      ...overrides,
    });
  const addRun = async (serverId: string, status: Run['status'] = 'queued') =>
    db
      .getRepository(Run)
      .save({ serverId, playbook: 'server_bootstrap', status });
  /** The server's activity: bootstrap outcomes are server-level rows. */
  const activityOf = (serverId: string) =>
    db.query(
      'SELECT kind, instance_id FROM activities WHERE server_id = $1 ORDER BY id',
      [serverId],
    );
  const reload = async (serverId: string, runId: string) => ({
    server: await db.getRepository(Server).findOneByOrFail({ id: serverId }),
    run: await db.getRepository(Run).findOneByOrFail({ id: runId }),
  });

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRootAsync({
          useFactory: () => databaseOptions(loadConfig().databaseUrl),
        }),
        EngineWorkersModule,
      ],
    }).compile();
    // Clean up before init(), which starts the worker and the sweep: a job
    // left by another test file must not be picked up and then deleted.
    db = moduleRef.get(DataSource);
    await resetDatabase(db);
    await moduleRef
      .get<Queue>(getQueueToken(ENGINE_QUEUE))
      .obliterate({ force: true });
    app = await moduleRef.init();
    teamId = (await db.getRepository(Team).save({ name: 'Ops' })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  it(
    'processes a queued job: the log grows while it runs, and the server ends ready',
    async () => {
      const server = await addServer();
      const run = await addRun(server.id);
      await app
        .get<Queue>(getQueueToken(ENGINE_QUEUE))
        .add(
          SERVER_BOOTSTRAP,
          { serverId: server.id, runId: run.id },
          { jobId: run.id },
        );

      const logWhileRunning: number[] = [];
      let current = await reload(server.id, run.id);
      const deadline = Date.now() + 9 * MINUTE;
      while (
        ['queued', 'running'].includes(current.run.status) &&
        Date.now() < deadline
      ) {
        if (current.run.status === 'running')
          logWhileRunning.push(current.run.log.length);
        await new Promise((resolve) => setTimeout(resolve, 300));
        current = await reload(server.id, run.id);
      }

      expect(current.run).toMatchObject({ status: 'success' });
      expect(current.run.finishedAt).toBeInstanceOf(Date);
      expect(current.server.status).toBe('ready');
      // The contract's fields (more may be added, never removed).
      expect(Object.keys(current.server.facts ?? {})).toEqual(
        expect.arrayContaining([
          'nginx_version',
          'postgres_version',
          'ubuntu_version',
          'uv_version',
          'python_versions',
          'wkhtmltopdf_version',
        ]),
      );
      // Seen growing from the database while the run was still running.
      expect(
        new Set(logWhileRunning.filter((n) => n > 0)).size,
      ).toBeGreaterThan(1);
      expect(current.run.log).toContain('PLAY RECAP');
      expect(current.run.log).not.toContain(devKey.split('\n')[1]);
      await vi.waitFor(async () =>
        expect(await activityOf(server.id)).toEqual([
          { kind: 'server.bootstrap_succeeded', instance_id: null },
        ]),
      );
      // M14: the success is a notification about the server, after `ready` is recorded.
      await vi.waitFor(async () =>
        expect(
          await db.query(
            'SELECT kind, instance_id, message, link FROM notifications WHERE team_id = $1',
            [teamId],
          ),
        ).toEqual([
          {
            kind: 'server_ready',
            instance_id: null,
            message: 'Server Test server is ready',
            link: `/teams/${teamId}/servers/${server.id}`,
          },
        ]),
      );
    },
    10 * MINUTE,
  );

  it(
    'marks the server unreachable when the host cannot be reached or its key is wrong',
    async () => {
      for (const [overrides, reason] of [
        [{ host: 'unreachable.invalid' }, 'UNREACHABLE'],
        [{ hostKey: otherHostKey }, 'Host key verification failed'],
      ] as const) {
        const server = await addServer(overrides);
        const run = await addRun(server.id);
        await app
          .get(ServerBootstrap)
          .run({ serverId: server.id, runId: run.id });
        const after = await reload(server.id, run.id);
        expect(after.run.status).toBe('failed');
        expect(after.server.status).toBe('unreachable');
        expect(after.run.log).toContain(reason);
        expect(after.run.log).not.toContain(devKey.split('\n')[1]);
        expect(await activityOf(server.id)).toMatchObject([
          { kind: 'server.bootstrap_failed' },
        ]);
      }
    },
    2 * MINUTE,
  );

  it('skips a job whose run is no longer queued', async () => {
    const server = await addServer({ status: 'failed' });
    const run = await addRun(server.id, 'failed');
    await app.get(ServerBootstrap).run({ serverId: server.id, runId: run.id });
    const after = await reload(server.id, run.id);
    expect(after.run).toMatchObject({ status: 'failed', log: '' });
    expect(after.server.status).toBe('failed');
    expect(await activityOf(server.id)).toEqual([]);
  });

  it('fails runs a restart interrupted, but leaves queued runs alone', async () => {
    const interrupted = await addServer();
    const running = await addRun(interrupted.id, 'running');
    const waiting = await addServer();
    const queued = await addRun(waiting.id, 'queued');

    await app.get(StaleRuns).sweep();

    const a = await reload(interrupted.id, running.id);
    expect(a.run.status).toBe('failed');
    expect(a.run.log).toContain(
      'Interrupted: Zillsh restarted during this run',
    );
    expect(a.server.status).toBe('failed');
    const b = await reload(waiting.id, queued.id);
    expect(b.run.status).toBe('queued');
    expect(b.server.status).toBe('bootstrapping');
  });

  it('runs no workers and no sweep when ZILL_ENGINE_WORKERS is false', async () => {
    expect(process.env.ZILL_ENGINE_WORKERS).toBe('false');
    const server = await addServer();
    const running = await addRun(server.id, 'running');

    const api = await createTestApp(); // the whole API, as the suite runs it
    try {
      expect(() => api.app.get(EngineProcessor, { strict: false })).toThrow();
      expect((await reload(server.id, running.id)).run.status).toBe('running');
    } finally {
      await api.app.close();
    }
  });
});
