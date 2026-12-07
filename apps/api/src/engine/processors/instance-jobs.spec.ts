import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { execFileSync } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  createTestApp,
  resetDatabase,
  sessionCookie,
} from '../../../test/app.js';
import { loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SERVER_BOOTSTRAP } from '../jobs.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { EngineWorkersModule } from './engine-workers.module.js';

// Deploys T-018's fixture repository on the compose test server, end to end:
// the API enqueues, this file's own workers process. Start the server first:
//   docker compose -f compose.dev.yml up -d --wait testserver
// A first deploy of Odoo 17.0 on a fresh test server takes about 10 minutes.
const MINUTE = 60_000;
const FIXTURE = '/workspace/infra/ansible/tests/sample-addons.sh';
const FIRST_COMMIT = 'c523b2815122a0d4a111e7fd033b1a567903192c';
const env = process.env as Record<string, string>;
const target = {
  host: 'testserver',
  port: 22,
  user: 'ubuntu',
  privateKey: readFileSync(env.ZILL_TESTSERVER_KEY, 'utf8'),
  hostKey: readFileSync(env.ZILL_TESTSERVER_HOST_KEY, 'utf8')
    .split(' ')
    .slice(0, 2)
    .join(' '),
};
const fixture = (...args: string[]) =>
  execFileSync(FIXTURE, args, { encoding: 'utf8' }).trim();
const password = 'a long enough password';

type RunRow = {
  status: string;
  log: string;
  started_at: Date | null;
  finished_at: Date | null;
};

describe('instance deploy and remove jobs', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let owner: string;
  let teamId: string;
  let serverId: string;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const run = async (runId: string): Promise<RunRow> =>
    (
      await db.query(
        'SELECT status, log, started_at, finished_at FROM runs WHERE id = $1',
        [runId],
      )
    )[0];
  const settled = async (runId: string, minutes: number) => {
    const deadline = Date.now() + minutes * MINUTE;
    let row = await run(runId);
    while (
      ['queued', 'running'].includes(row.status) &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 1000));
      row = await run(runId);
    }
    return row;
  };
  const newProject = async (name: string) =>
    (
      await request(ctx.http)
        .post(team('/projects'))
        .set('Cookie', owner)
        .send({
          name,
          gitUrl: 'git@testserver:/srv/git/sample_addons.git',
          odooVersion: '17.0',
          serverId,
        })
        .expect(201)
    ).body as { id: string; deployKey: string };
  const deploy = async (projectId: string) => {
    await request(ctx.http)
      .post(team(`/projects/${projectId}/branches/main/builds`))
      .set('Cookie', owner)
      .expect(202);
    const [build] = await db.query(
      `SELECT b.id, b.run_id, i.id AS instance_id, i.hostname FROM builds b JOIN branches br ON br.id = b.branch_id
       JOIN instances i ON i.branch_id = br.id WHERE br.project_id = $1 ORDER BY b.created_at DESC LIMIT 1`,
      [projectId],
    );
    return build as {
      id: string;
      run_id: string;
      instance_id: string;
      hostname: string;
    };
  };
  const onServer = (script: string) =>
    new SshExec().run(target, ['sh', '-c', script], { timeoutMs: 60_000 });

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    ctx = await createTestApp();
    db = ctx.dataSource;
    await resetDatabase(db);
    await ctx.app
      .get<Queue>(getQueueToken(ENGINE_QUEUE))
      .obliterate({ force: true });
    // The API app enqueues; this module, sharing its database and Redis, processes.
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
      await request(ctx.http)
        .post('/setup')
        .send({ name: 'Owner', email: 'owner@example.test', password }),
    );
    teamId = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Ops' })
    ).body.id;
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
    // The test server trusts the compose key, not the one Zill generated.
    await db.query(
      'UPDATE servers SET private_key = $2, host_key = $3 WHERE id = $1',
      [
        serverId,
        workers.get(SecretBox).encrypt(target.privateKey),
        target.hostKey,
      ],
    );
    expect(fixture('publish')).toBe(FIRST_COMMIT);
  }, 2 * MINUTE);

  afterAll(async () => {
    await workers?.close();
    await ctx?.app.close();
  });

  it(
    'deploys, redeploys a new commit, refuses a wrong key, and removes without a trace',
    async () => {
      // Bootstrap (idempotent), with a deploy queued while it runs: one at a time per server.
      const [{ id: bootstrapRun }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'queued') RETURNING id`,
        [serverId],
      );
      await ctx.app
        .get<Queue>(getQueueToken(ENGINE_QUEUE))
        .add(
          SERVER_BOOTSTRAP,
          { serverId, runId: bootstrapRun },
          { jobId: bootstrapRun },
        );
      while ((await run(bootstrapRun)).status === 'queued')
        await new Promise((r) => setTimeout(r, 300));

      const project = await newProject('Sample addons');
      fixture('authorize', project.deployKey);
      const first = await deploy(project.id);

      const boot = await settled(bootstrapRun, 10);
      expect(boot.status).toBe('success');
      const deployed = await settled(first.run_id, 20);
      expect(deployed.status, deployed.log.slice(-3000)).toBe('success');
      // Criterion 4: the deploy started only after the bootstrap had finished.
      expect(deployed.started_at!.getTime()).toBeGreaterThanOrEqual(
        boot.finished_at!.getTime(),
      );

      // Criterion 1: the build holds the commit, the instance runs and answers through Nginx.
      const [build] = await db.query(
        'SELECT commit, commit_message FROM builds WHERE id = $1',
        [first.id],
      );
      expect(build).toEqual({
        commit: FIRST_COMMIT,
        commit_message: 'Add the sample module',
      });
      const [instance] = await db.query(
        'SELECT status, current_build_id FROM instances WHERE id = $1',
        [first.instance_id],
      );
      expect(instance).toEqual({
        status: 'running',
        current_build_id: first.id,
      });
      expect(first.hostname).toBe('main-sample-addons.zill.test');
      const login = await fetch('http://testserver/web/login', {
        headers: { Host: first.hostname },
      });
      expect(login.status).toBe(200);
      expect(await login.text()).toContain('name="login"');

      // Criterion 2: a new commit, deployed again.
      const second = fixture('commit', 'Second build');
      const again = await deploy(project.id);
      expect(again.instance_id).toBe(first.instance_id);
      const redeployed = await settled(again.run_id, 15);
      expect(redeployed.status, redeployed.log.slice(-3000)).toBe('success');
      expect(
        (
          await db.query('SELECT commit FROM builds WHERE id = $1', [again.id])
        )[0].commit,
      ).toBe(second);

      // Criterion 5: a deploy key the git server does not know fails, and no key reaches the log.
      const unknown = await newProject('Unknown key');
      const refused = await deploy(unknown.id);
      const failed = await settled(refused.run_id, 10);
      expect(failed.status).toBe('failed');
      expect(failed.log).toMatch(/Permission denied \(publickey\)/);
      expect(failed.log).not.toMatch(/PRIVATE KEY|b3BlbnNzaC1rZXk/);
      expect(
        (
          await db.query('SELECT status FROM instances WHERE id = $1', [
            refused.instance_id,
          ])
        )[0].status,
      ).toBe('failed');
      // A failed build raises an alert.
      const [alert] = await db.query(
        `SELECT message FROM notifications WHERE team_id = $1 AND kind = 'run_failed'`,
        [teamId],
      );
      expect(alert?.message).toMatch(/Build of main on Unknown key failed/);

      // Criterion 3: removal deletes the instance and branch, and leaves nothing on the server.
      for (const p of [project.id, unknown.id]) {
        await request(ctx.http)
          .delete(team(`/projects/${p}/branches/main`))
          .set('Cookie', owner)
          .expect(202);
      }
      const removals: { id: string }[] = await db.query(
        `SELECT id FROM runs WHERE playbook = 'instance_remove' AND server_id = $1`,
        [serverId],
      );
      expect(removals).toHaveLength(2);
      for (const r of removals)
        expect((await settled(r.id, 5)).status).toBe('success');
      expect(await db.query('SELECT id FROM branches')).toEqual([]);
      expect(await db.query('SELECT id FROM instances')).toEqual([]);
      for (const id of [first.instance_id, refused.instance_id]) {
        const trace = await onServer(
          [
            `id zill_${id} 2>/dev/null && echo user`,
            `test -e /opt/zill/instances/${id} && echo home`,
            `test -e /etc/nginx/sites-enabled/zill-${id}.conf && echo site`,
            `sudo -n -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname = 'zill_${id}'" | grep -q 1 && echo database`,
            `systemctl is-active -q zill-odoo@${id} && echo unit`,
            'true',
          ].join('; '),
        );
        expect(trace.stdout.trim()).toBe('');
      }
    },
    45 * MINUTE,
  );
});
