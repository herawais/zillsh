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
import { SETUP_TOKEN } from '../../../test/test-env.js';
import { loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SERVER_BOOTSTRAP } from '../jobs.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { EngineWorkersModule } from './engine-workers.module.js';

// Builds T-018's fixture at each stage on the compose test server, bootstrapping it first:
//   docker compose -f compose.dev.yml up -d --wait testserver
const MINUTE = 60_000;
const FIXTURE = '/workspace/infra/ansible/tests/sample-addons.sh';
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

describe('builds by stage', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;
  let serverId: string;
  const removeLater: string[] = [];

  const team = (path: string) => `/teams/${teamId}${path}`;
  const sql = async (instanceId: string, query: string) => {
    const result = await new SshExec().run(target, [
      'sudo',
      '-n',
      '-u',
      `zill_${instanceId}`,
      'psql',
      '-d',
      `zill_${instanceId}`,
      '-tAc',
      query,
    ]);
    if (result.exitCode !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  /** Builds a branch at a stage: the stage is set before the job runs, as a user would before building. */
  const build = async (projectId: string, branch: string, stage?: string) => {
    await queue.pause();
    try {
      await request(ctx.http)
        .post(team(`/projects/${projectId}/branches/${branch}/builds`))
        .set('Cookie', owner)
        .expect(202);
      if (stage)
        await request(ctx.http)
          .patch(team(`/projects/${projectId}/branches/${branch}`))
          .set('Cookie', owner)
          .send({ stage })
          .expect(200);
    } finally {
      await queue.resume();
    }
    const [row] = await db.query(
      `SELECT b.run_id, i.id AS instance_id FROM builds b JOIN branches br ON br.id = b.branch_id
       JOIN instances i ON i.branch_id = br.id WHERE br.project_id = $1 AND br.name = $2
       ORDER BY b.created_at DESC LIMIT 1`,
      [projectId, branch],
    );
    const deadline = performance.now() + 20 * MINUTE;
    let run: {
      status: string;
      log: string;
      result: Record<string, unknown> | null;
    };
    do {
      await new Promise((r) => setTimeout(r, 1000));
      [run] = await db.query(
        'SELECT status, log, result FROM runs WHERE id = $1',
        [row.run_id],
      );
    } while (
      ['queued', 'running'].includes(run.status) &&
      performance.now() < deadline
    );
    expect(run.status, run.log.slice(-3000)).toBe('success');
    return {
      instanceId: row.instance_id as string,
      log: run.log,
      result: run.result,
    };
  };
  const newProject = async (name: string) => {
    const created = (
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
    fixture('authorize', created.deployKey);
    removeLater.push(created.id);
    return created.id;
  };
  const demo = (instanceId: string) =>
    sql(instanceId, "SELECT demo FROM ir_module_module WHERE name = 'base'");

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    // A run that crashed may have left instances running: their ports would answer for ours.
    await new SshExec().run(target, [
      'sh',
      '-c',
      "sudo -n systemctl stop 'zill-odoo@*' 2>/dev/null; true",
    ]);
    ctx = await createTestApp();
    db = ctx.dataSource;
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await resetDatabase(db);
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
    let status = 'queued';
    for (
      let waited = 0;
      ['queued', 'running'].includes(status) && waited < 10 * MINUTE;
      waited += 1000
    ) {
      await new Promise((r) => setTimeout(r, 1000));
      [{ status }] = await db.query('SELECT status FROM runs WHERE id = $1', [
        runId,
      ]);
    }
    expect(status).toBe('success');
    fixture('publish');
  }, 12 * MINUTE);

  afterAll(async () => {
    // Leave the test server as it was: remove every instance this file deployed.
    for (const projectId of removeLater)
      for (const { name } of await db.query(
        'SELECT name FROM branches WHERE project_id = $1',
        [projectId],
      ))
        await request(ctx.http)
          .delete(team(`/projects/${projectId}/branches/${name}`))
          .set('Cookie', owner);
    const deadline = performance.now() + 5 * MINUTE;
    while (
      (
        await db.query(
          `SELECT 1 FROM runs WHERE status IN ('queued', 'running')`,
        )
      ).length &&
      performance.now() < deadline
    )
      await new Promise((r) => setTimeout(r, 1000));
    await workers?.close();
    await ctx?.app.close();
  }, 6 * MINUTE);

  it(
    'production starts without demo data and keeps its data; development gets demo data every time',
    async () => {
      const shop = await newProject('Shop');
      const first = await build(shop, 'main', 'production');
      expect(await demo(first.instanceId)).toBe('f');
      await sql(
        first.instanceId,
        "INSERT INTO ir_config_parameter (key, value) VALUES ('zill.survivor', 'yes')",
      );
      const second = await build(shop, 'main');
      expect(second.instanceId).toBe(first.instanceId);
      expect(
        await sql(
          first.instanceId,
          "SELECT value FROM ir_config_parameter WHERE key = 'zill.survivor'",
        ),
      ).toBe('yes');

      // Criterion 2: a staging branch of the same project gets a neutralized copy of production.
      fixture('branch', 'staging');
      const copy = await build(shop, 'staging', 'staging');
      expect(copy.instanceId).not.toBe(first.instanceId);
      expect(copy.result).toMatchObject({ database: 'copied' });
      // T-041: its build.succeeded names production, so production's feed shows the copy.
      await vi.waitFor(
        async () =>
          expect(
            await db.query(
              `SELECT related_instance_id FROM activities WHERE kind = 'build.succeeded' AND instance_id = $1`,
              [copy.instanceId],
            ),
          ).toEqual([{ related_instance_id: first.instanceId }]),
        { timeout: 10_000, interval: 200 },
      );
      const param = (id: string, key: string) =>
        sql(id, `SELECT value FROM ir_config_parameter WHERE key = '${key}'`);
      expect(await param(copy.instanceId, 'zill.survivor')).toBe('yes');
      expect(await param(copy.instanceId, 'database.is_neutralized')).toMatch(
        /^true$/i,
      );
      expect(await demo(copy.instanceId)).toBe('f');
      // Production is only read: not neutralized, and its own secret kept.
      expect(await param(first.instanceId, 'database.is_neutralized')).toBe('');
      expect(await param(copy.instanceId, 'database.secret')).not.toBe(
        await param(first.instanceId, 'database.secret'),
      );

      const lab = await newProject('Lab');
      const dev = await build(lab, 'main');
      expect(await demo(dev.instanceId)).toBe('t');
    },
    40 * MINUTE,
  );

  it(
    'staging without a production instance builds fresh, and says why',
    async () => {
      const preview = await newProject('Preview');
      const staging = await build(preview, 'main', 'staging');
      expect(staging.log).toContain(
        'Zillsh: building staging with a fresh database: the project has no production branch.',
      );
      expect(await demo(staging.instanceId)).toBe('f');
    },
    20 * MINUTE,
  );
});
