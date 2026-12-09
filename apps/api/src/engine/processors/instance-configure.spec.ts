import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { lookup } from 'node:dns/promises';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  createTestApp,
  resetDatabase,
  sessionCookie,
} from '../../../test/app.js';
import { SETUP_TOKEN } from '../../../test/test-env.js';
import {
  fixture,
  testServer as target,
  viaNginx,
} from '../../../test/testserver.js';
import { loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import type { LiveEvent } from '../../modules/activity/kinds.js';
import { LiveEvents } from '../../modules/activity/live-events.js';
import type { InstanceSettings } from '../../modules/projects/instance-settings.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { INSTANCE_CONFIGURE, SERVER_BOOTSTRAP } from '../jobs.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { EngineWorkersModule } from './engine-workers.module.js';
import { StaleRuns } from './stale-runs.js';

// An instance's settings, end to end on the compose test server (T-061): the
// API stores and queues, this file's own workers run instance_configure and
// instance_deploy. Start the server first:
//   docker compose -f compose.dev.yml up -d --wait testserver
const MINUTE = 60_000;
const password = 'a long enough password';
const SOON = { timeout: 10_000, interval: 200 };
const PROBE = "{{ lookup('pipe','id') }}";

type RunRow = {
  status: string;
  log: string;
  result: Record<string, unknown> | null;
};

describe('instance settings on the server', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;
  let serverId: string;
  let projectId: string;
  const events: LiveEvent[] = [];
  let unsubscribe: (() => Promise<void>) | undefined;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const onServer = async (script: string) => {
    const result = await new SshExec().run(target, ['sh', '-c', script], {
      timeoutMs: 60_000,
    });
    expect(result.exitCode, result.stderr).toBe(0);
    return result.stdout;
  };
  const home = (id: string) => `/opt/zill/instances/${id}`;
  const odooConf = (id: string) =>
    onServer(`sudo -n cat ${home(id)}/odoo.conf`);
  const extras = async (id: string) =>
    (await onServer(`sudo -n cat ${home(id)}/extra-requirements.txt`)).trim();
  const settled = async (runId: string, minutes: number): Promise<RunRow> => {
    const deadline = performance.now() + minutes * MINUTE;
    let row: RunRow;
    do {
      await new Promise((r) => setTimeout(r, 1000));
      [row] = await db.query(
        'SELECT status, log, result FROM runs WHERE id = $1',
        [runId],
      );
    } while (
      ['queued', 'running'].includes(row.status) &&
      performance.now() < deadline
    );
    return row;
  };
  /** Builds main at a stage set before the job runs, and waits for it. */
  const build = async (stage: string) => {
    await queue.pause();
    try {
      await request(ctx.http)
        .post(team(`/projects/${projectId}/branches/main/builds`))
        .set('Cookie', owner)
        .expect(202);
      await request(ctx.http)
        .patch(team(`/projects/${projectId}/branches/main`))
        .set('Cookie', owner)
        .send({ stage })
        .expect(200);
    } finally {
      await queue.resume();
    }
    const [row] = await db.query(
      `SELECT b.run_id, i.id AS instance_id FROM builds b JOIN branches br ON br.id = b.branch_id
       JOIN instances i ON i.branch_id = br.id WHERE br.project_id = $1
       ORDER BY b.created_at DESC LIMIT 1`,
      [projectId],
    );
    const run = await settled(row.run_id, 20);
    expect(run.status, run.log.slice(-3000)).toBe('success');
    return { instanceId: row.instance_id as string, run };
  };
  const settingsOf = async (id: string) =>
    (
      await request(ctx.http)
        .get(team(`/instances/${id}/settings`))
        .set('Cookie', owner)
        .expect(200)
    ).body as InstanceSettings & {
      requirements: string | null;
      pending: unknown;
      lastRun: { id: string; status: string } | null;
    };
  /**
   * Queues a settings run as the API would, but with settings the API
   * refuses: the engine and the playbook must cope with them too.
   */
  const configureBehindTheApi = async (
    id: string,
    settings: InstanceSettings,
  ) => {
    const [{ id: runId }] = await db.query(
      `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'instance_configure', 'queued') RETURNING id`,
      [serverId],
    );
    await db.query(
      `UPDATE instances SET pending_settings = $2, settings_run_id = $3 WHERE id = $1`,
      [id, JSON.stringify(settings), runId],
    );
    await queue.add(
      INSTANCE_CONFIGURE,
      { instanceId: id, runId },
      { jobId: runId },
    );
    return runId as string;
  };
  const instanceChanges = (id: string) =>
    events.filter(
      (e) => e.type === 'changed' && e.kind === 'instance' && e.id === id,
    ).length;
  const settingsKinds = async (id: string) =>
    (
      (await db.query(
        `SELECT kind FROM activities WHERE instance_id = $1 AND kind LIKE 'settings.%' ORDER BY id`,
        [id],
      )) as { kind: string }[]
    ).map((a) => a.kind);

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    // A run that crashed may have left instances running: their ports would answer for ours.
    await onServer("sudo -n systemctl stop 'zill-odoo@*' 2>/dev/null; true");
    ctx = await createTestApp();
    db = ctx.dataSource;
    await resetDatabase(db);
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await queue.obliterate({ force: true });
    workers = await (
      await Test.createTestingModule({
        imports: [
          TypeOrmModule.forRootAsync({
            useFactory: () => databaseOptions(loadConfig().databaseUrl),
          }),
          EngineWorkersModule,
        ],
      }).compile()
    ).init();
    owner = sessionCookie(
      await request(ctx.http).post('/setup').send({
        name: 'Owner',
        email: 'owner@example.test',
        password,
        token: SETUP_TOKEN,
      }),
    );
    teamId = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Ops' })
    ).body.id;
    unsubscribe = await ctx.app
      .get(LiveEvents, { strict: false })
      .subscribe(teamId, (event) => events.push(event));
    await request(ctx.http)
      .patch(team(''))
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
    serverId = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
    // The test server trusts the compose key, not the one Zillsh generated.
    await db.query(
      `UPDATE servers SET private_key = $2, host_key = $3, status = 'ready' WHERE id = $1`,
      [
        serverId,
        workers.get(SecretBox).encrypt(target.privateKey),
        target.hostKey,
      ],
    );
    // Bootstrap (quick when already done), so this file runs on a fresh test server too.
    const [{ id: runId }] = await db.query(
      `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'queued') RETURNING id`,
      [serverId],
    );
    await queue.add(SERVER_BOOTSTRAP, { serverId, runId }, { jobId: runId });
    expect((await settled(runId, 10)).status).toBe('success');
    fixture('publish');
    const project = (
      await request(ctx.http)
        .post(team('/projects'))
        .set('Cookie', owner)
        .send({
          name: 'Sample addons',
          gitUrl: 'git@testserver:/srv/git/sample_addons.git',
          odooVersion: '17.0',
          serverId,
        })
        .expect(201)
    ).body as { id: string; deployKey: string };
    projectId = project.id;
    fixture('authorize', project.deployKey);
  }, 12 * MINUTE);

  afterAll(async () => {
    await unsubscribe?.();
    await workers?.close();
    await ctx?.app.close();
  });

  it(
    'applies settings, keeps them through a failed run and a deploy, and removes the instance',
    async () => {
      // A production instance, deployed: its settings start empty, and the
      // deploy reported the repository's requirements.txt.
      const { instanceId: id } = await build('production');
      expect(await settingsOf(id)).toEqual({
        odooOptions: {},
        pythonPackages: [],
        requirements: 'tabulate==0.9.0',
        pending: null,
        lastRun: null,
      });

      // Criterion 3: saved through the API, applied by instance_configure.
      const changesBefore = instanceChanges(id);
      const saved = await request(ctx.http)
        .put(team(`/instances/${id}/settings`))
        .set('Cookie', owner)
        .send({
          odooOptions: { workers: '2', smtp_server: 'smtp.example.test' },
          pythonPackages: ['tabulate==0.9.0'],
        })
        .expect(202);
      const first = await settled(saved.body.pending.runId, 5);
      expect(first.status, first.log.slice(-3000)).toBe('success');
      await vi.waitFor(
        async () =>
          expect(await settingsKinds(id)).toEqual([
            'settings.queued',
            'settings.applied',
          ]),
        SOON,
      );
      expect(await settingsOf(id)).toMatchObject({
        odooOptions: { workers: '2', smtp_server: 'smtp.example.test' },
        pythonPackages: ['tabulate==0.9.0'],
        pending: null,
        lastRun: { id: saved.body.pending.runId, status: 'success' },
      });
      const conf = await odooConf(id);
      expect(conf).toMatch(/^workers = 2$/m);
      expect(conf).toMatch(/^smtp_server = smtp\.example\.test$/m);
      expect(await extras(id)).toBe('tabulate==0.9.0');
      // Prefork: the main process, 2 HTTP workers, cron workers and the gevent one.
      const processes = await onServer(
        `pgrep -u zill_${id} -f odoo-bin | wc -l`,
      );
      expect(Number(processes.trim())).toBeGreaterThanOrEqual(4);
      expect((await viaNginx('main-sample-addons.zill.test')).status).toBe(200);
      // Open pages hear of the save, then of the outcome.
      expect(instanceChanges(id) - changesBefore).toBe(2);

      // Criterion 4 with the real playbook: a template reaches odoo.conf as
      // written. The API refuses braces, so it goes in behind it.
      const probed = await settled(
        await configureBehindTheApi(id, {
          odooOptions: {
            workers: '2',
            smtp_server: 'smtp.example.test',
            x_probe: PROBE,
          },
          pythonPackages: ['tabulate==0.9.0'],
        }),
        5,
      );
      expect(probed.status, probed.log.slice(-3000)).toBe('success');
      expect(await odooConf(id)).toContain(`\nx_probe = ${PROBE}\n`);
      expect(probed.log).not.toMatch(/uid=\d+/);

      // Criterion 3: workers "abc". The API refuses it; behind it, Odoo
      // fails to start, the playbook rolls back, and the applied settings stay.
      const refused = await request(ctx.http)
        .put(team(`/instances/${id}/settings`))
        .set('Cookie', owner)
        .send({ odooOptions: { workers: 'abc' }, pythonPackages: [] })
        .expect(400);
      expect(refused.body.errors).toEqual([
        {
          field: 'odooOptions',
          option: 'workers',
          message: 'must be a whole number of 0 or more',
        },
      ]);
      const broken = await configureBehindTheApi(id, {
        odooOptions: { workers: 'abc' },
        pythonPackages: [],
      });
      const failed = await settled(broken, 8);
      expect(failed.status).toBe('failed');
      expect(failed.log).toContain('The previous settings were restored');
      await vi.waitFor(
        async () =>
          expect((await settingsKinds(id)).at(-1)).toBe('settings.failed'),
        SOON,
      );
      expect(await settingsOf(id)).toMatchObject({
        odooOptions: {
          workers: '2',
          smtp_server: 'smtp.example.test',
          x_probe: PROBE,
        },
        pythonPackages: ['tabulate==0.9.0'],
        pending: null,
        lastRun: { id: broken, status: 'failed' },
      });
      expect(await odooConf(id)).toMatch(/^workers = 2$/m);
      expect((await viaNginx('main-sample-addons.zill.test')).status).toBe(200);

      // A settings run a restart interrupted fails as any run, and its
      // settings are dropped.
      const [{ id: interrupted }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status, started_at)
         VALUES ($1, 'instance_configure', 'running', now()) RETURNING id`,
        [serverId],
      );
      await db.query(
        `UPDATE instances SET pending_settings = $2, settings_run_id = $3 WHERE id = $1`,
        [
          id,
          JSON.stringify({ odooOptions: {}, pythonPackages: [] }),
          interrupted,
        ],
      );
      await workers.get(StaleRuns).sweep();
      expect((await settled(interrupted, 1)).status).toBe('failed');
      expect(await settingsOf(id)).toMatchObject({
        odooOptions: { workers: '2' },
        pending: null,
      });
      await db.query(`UPDATE servers SET status = 'ready' WHERE id = $1`, [
        serverId,
      ]);

      // Criterion 3: a following deploy keeps the applied settings. Moved to
      // staging, the stage catches mail, so smtp_* stays out of odoo.conf
      // (the playbook would refuse it) yet stays stored.
      const { run: deployed } = await build('staging');
      expect(deployed.result?.requirements).toBe('tabulate==0.9.0');
      const kept = await odooConf(id);
      expect(kept).toMatch(/^workers = 2$/m);
      expect(kept).toContain(`\nx_probe = ${PROBE}\n`);
      expect(kept).not.toContain('smtp.example.test');
      expect(kept).toMatch(/^smtp_server = 127\.0\.0\.1$/m); // the mail catcher's
      expect(await extras(id)).toBe('tabulate==0.9.0');
      expect(await settingsOf(id)).toMatchObject({
        odooOptions: { workers: '2', smtp_server: 'smtp.example.test' },
        pythonPackages: ['tabulate==0.9.0'],
        requirements: 'tabulate==0.9.0',
      });
      expect((await viaNginx('main-sample-addons.zill.test')).status).toBe(200);

      // Clean up: the instance leaves nothing behind.
      const removal = (
        await request(ctx.http)
          .delete(team(`/projects/${projectId}/branches/main`))
          .set('Cookie', owner)
          .expect(202)
      ).body.runId as string;
      expect((await settled(removal, 5)).status).toBe('success');
    },
    45 * MINUTE,
  );
});
