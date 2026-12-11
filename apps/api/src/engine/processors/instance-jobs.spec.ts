import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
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
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SERVER_BOOTSTRAP } from '../jobs.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { EngineWorkersModule } from './engine-workers.module.js';

// Creates, updates, copies and removes instances of T-018's fixture repository
// on the compose test server, end to end: the API enqueues, this file's own
// workers process. Start the server first:
//   docker compose -f compose.dev.yml up -d --wait testserver
// The first instance of Odoo 17.0 on a fresh test server takes about 10 minutes.
const MINUTE = 60_000;
const FIRST_COMMIT = 'c523b2815122a0d4a111e7fd033b1a567903192c';
const password = 'a long enough password';
/** The engine records and signals just after a run's status changes: wait for it. */
const SOON = { timeout: 10_000, interval: 200 };

type RunRow = {
  status: string;
  log: string;
  started_at: Date | null;
  finished_at: Date | null;
};
type Repository = { id: string; deployKey: string; webhookSecret: string };

/** POSTs JSON through the test server's Nginx by host name. */
const postViaNginx = (hostname: string, path: string, body: object) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = httpRequest(
      {
        host: 'testserver',
        path,
        method: 'POST',
        headers: {
          Host: hostname,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
        },
      },
      (res) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString()));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: text }),
        );
      },
    );
    req.on('error', reject);
    req.end(data);
  });

describe('instance update and remove jobs', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;
  let serverId: string;
  let ownerId: string;
  // Every event the team's open dashboards would get, with when it arrived.
  const events: { at: number; event: LiveEvent }[] = [];
  let unsubscribe: (() => Promise<void>) | undefined;

  const team = (path: string) => `/teams/${teamId}${path}`;
  /** The instance's activity, oldest first. */
  const activityOf = async (instanceId: string) =>
    (await db.query(
      `SELECT kind, link, actor_id, server_id, related_instance_id FROM activities
       WHERE team_id = $1 AND instance_id = $2 ORDER BY id`,
      [teamId, instanceId],
    )) as {
      kind: string;
      link: string;
      actor_id: string | null;
      server_id: string | null;
      related_instance_id: string | null;
    }[];
  /** The instance's activity kinds, once there are at least `count`. */
  const kindsOf = async (instanceId: string, count: number) => {
    let kinds: string[] = [];
    await vi.waitFor(async () => {
      kinds = (await activityOf(instanceId)).map((a) => a.kind);
      expect(kinds.length).toBeGreaterThanOrEqual(count);
    }, SOON);
    return kinds;
  };
  const changed = (kind: string, id: string) =>
    events.filter(
      ({ event }) =>
        event.type === 'changed' && event.kind === kind && event.id === id,
    );
  const run = async (runId: string): Promise<RunRow> =>
    (
      await db.query(
        'SELECT status, log, started_at, finished_at FROM runs WHERE id = $1',
        [runId],
      )
    )[0];
  const settled = async (runId: string, minutes: number) => {
    // performance.now(): a wall clock jumps when the machine wakes from sleep.
    const deadline = performance.now() + minutes * MINUTE;
    let row = await run(runId);
    while (
      ['queued', 'running'].includes(row.status) &&
      performance.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 1000));
      row = await run(runId);
    }
    return row;
  };
  /** Waits for an update's run, and expects it to end with `status`. */
  const finished = async (
    update: { id: string; runId: string },
    minutes: number,
    status = 'success',
  ) => {
    const row = await settled(update.runId, minutes);
    expect(row.status, row.log.slice(-3000)).toBe(status);
    return row;
  };
  const updateRow = async (updateId: string) =>
    (
      await db.query(
        `SELECT trigger, upgrade, database, copy_from_id, repositories, skipped_upgrades
         FROM updates WHERE id = $1`,
        [updateId],
      )
    )[0] as {
      trigger: string;
      upgrade: unknown;
      database: string;
      copy_from_id: string | null;
      repositories: { id: string; branch: string; commit: string }[];
      skipped_upgrades: string[];
    };
  const instanceRow = async (instanceId: string) =>
    (
      await db.query(
        'SELECT status, current_update_id, managed_conf FROM instances WHERE id = $1',
        [instanceId],
      )
    )[0] as {
      status: string;
      current_update_id: string | null;
      managed_conf: string | null;
    };
  /**
   * An instance with the fixture repository attached before its creation
   * runs: the queue waits while it is created and its key authorized.
   */
  const newInstance = async (
    name: string,
    body: object = {},
    { authorize = true } = {},
  ) => {
    await queue.pause();
    try {
      const created = (
        await request(ctx.http)
          .post(team('/instances'))
          .set('Cookie', owner)
          .send({ name, odooVersion: '17.0', serverId, ...body })
          .expect(201)
      ).body as {
        instance: { id: string; hostname: string };
        update: { id: string; runId: string };
        adminPassword: string;
      };
      const repository = (
        await request(ctx.http)
          .post(team(`/instances/${created.instance.id}/repositories`))
          .set('Cookie', owner)
          .send({
            url: 'git@testserver:/srv/git/sample_addons.git',
            branch: 'main',
            updateOnPush: true,
          })
          .expect(201)
      ).body as Repository;
      if (authorize) fixture('authorize', repository.deployKey);
      return { ...created, repository };
    } finally {
      await queue.resume();
    }
  };
  const onServer = (script: string) =>
    new SshExec().run(target, ['sh', '-c', script], { timeoutMs: 120_000 });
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
  const param = (instanceId: string, key: string) =>
    sql(
      instanceId,
      `SELECT value FROM ir_config_parameter WHERE key = '${key}'`,
    );
  /** Odoo's JSON-RPC login as `admin`, through Nginx: the user id, or null. */
  const logIn = async (
    instance: { id: string; hostname: string },
    adminPassword: string,
  ) => {
    const res = await postViaNginx(
      instance.hostname,
      '/web/session/authenticate',
      {
        jsonrpc: '2.0',
        method: 'call',
        params: {
          db: `zill_${instance.id}`,
          login: 'admin',
          password: adminPassword,
        },
      },
    );
    expect(res.status).toBe(200);
    const answer = JSON.parse(res.body) as { result?: { uid?: number } };
    return answer.result?.uid ?? null;
  };
  /** Sends a mail from the instance's Odoo (only base: ir.mail_server), as its own user. */
  const sendMail = (instanceId: string, subject: string) =>
    onServer(
      [
        `sudo -n -u zill_${instanceId} sh -c 'cd /opt/zill/instances/${instanceId} && . ./instance.env && venv/bin/python "$ZILL_ODOO_SOURCE/odoo-bin" shell -c odoo.conf -d zill_${instanceId} --no-http' <<'PY'`,
        "server = env['ir.mail_server']",
        `server.send_email(server.build_email('odoo@example.test', ['someone@example.test'], '${subject}', 'Caught'))`,
        'env.cr.commit()',
        'PY',
      ].join('\n'),
    );
  /** The subjects Mailpit caught with the instance's tag. */
  const caught = async (instanceId: string) => {
    const result = await onServer(
      `curl -sf 'http://127.0.0.1:8025/api/v1/search?query=tag:zill_${instanceId}&limit=50'`,
    );
    expect(result.exitCode, result.stderr).toBe(0);
    return (
      JSON.parse(result.stdout) as { messages: { Subject: string }[] }
    ).messages.map((m) => m.Subject);
  };
  /** What of the instance is on the server: '' when nothing is. */
  const traceOf = async (instanceId: string) =>
    (
      await onServer(
        [
          `id zill_${instanceId} >/dev/null 2>&1 && echo user`,
          `test -e /opt/zill/instances/${instanceId} && echo home`,
          `test -e /etc/nginx/sites-enabled/zill-${instanceId}.conf && echo site`,
          `sudo -n -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname = 'zill_${instanceId}'" | grep -q 1 && echo database`,
          `systemctl is-active -q zill-odoo@${instanceId} && echo unit`,
          'true',
        ].join('; '),
      )
    ).stdout.trim();

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    // A run that crashed may have left instances running: their ports would answer for ours.
    expect(
      (await onServer("sudo -n systemctl stop 'zill-odoo@*' 2>/dev/null; true"))
        .exitCode,
    ).toBe(0);
    ctx = await createTestApp();
    db = ctx.dataSource;
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await resetDatabase(db);
    await queue.obliterate({ force: true });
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
    [{ id: ownerId }] = await db.query(
      `SELECT id FROM users WHERE email = 'owner@example.test'`,
    );
    unsubscribe = await ctx.app
      .get(LiveEvents, { strict: false })
      .subscribe(teamId, (event) =>
        events.push({ at: performance.now(), event }),
      );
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
    // The test server trusts the compose key, not the one Zillsh generated;
    // ready, so instances can be created while its bootstrap runs again.
    await db.query(
      `UPDATE servers SET private_key = $2, host_key = $3, status = 'ready' WHERE id = $1`,
      [
        serverId,
        workers.get(SecretBox).encrypt(target.privateKey),
        target.hostKey,
      ],
    );
    expect(fixture('publish')).toBe(FIRST_COMMIT);
  }, 2 * MINUTE);

  afterAll(async () => {
    await unsubscribe?.();
    await workers?.close();
    await ctx?.app.close();
  });

  it(
    'creates, updates on a push and on demand, copies, and removes without a trace',
    async () => {
      // Bootstrap (idempotent), with a creation queued behind it: one run at a time per server.
      const [{ id: bootstrapRun }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'queued') RETURNING id`,
        [serverId],
      );
      await queue.add(
        SERVER_BOOTSTRAP,
        { serverId, runId: bootstrapRun },
        { jobId: bootstrapRun },
      );
      while ((await run(bootstrapRun)).status === 'queued')
        await new Promise((r) => setTimeout(r, 300));

      // Creation: a production 17.0 instance with one repository.
      const shop = await newInstance('sample-addons', { production: true });
      const { instance } = shop;
      expect(instance.hostname).toBe('sample-addons.zill.test');
      const boot = await settled(bootstrapRun, 10);
      expect(boot.status).toBe('success');
      const created = await finished(shop.update, 25);
      expect(created.started_at!.getTime()).toBeGreaterThanOrEqual(
        boot.finished_at!.getTime(),
      );
      // The password is in no log or row: its encrypted copy went when the run ended.
      expect(created.log).not.toContain(shop.adminPassword);
      expect(
        await db.query(
          'SELECT count(*)::int AS n FROM updates WHERE admin_password IS NOT NULL',
        ),
      ).toEqual([{ n: 0 }]);
      expect(
        JSON.stringify(await db.query('SELECT * FROM updates')),
      ).not.toContain(shop.adminPassword);

      // The update holds the commit it deployed; the repository is pinned to it.
      expect((await updateRow(shop.update.id)).repositories).toEqual([
        {
          id: shop.repository.id,
          name: 'srv/git/sample_addons',
          branch: 'main',
          commit: FIRST_COMMIT,
          commitMessage: 'Add the sample module',
        },
      ]);
      expect(
        await db.query(
          'SELECT deployed_commit, target FROM repositories WHERE id = $1',
          [shop.repository.id],
        ),
      ).toEqual([{ deployed_commit: FIRST_COMMIT, target: FIRST_COMMIT }]);
      const row = await instanceRow(instance.id);
      expect(row).toMatchObject({
        status: 'running',
        current_update_id: shop.update.id,
      });
      expect(row.managed_conf).toMatch(/^; Managed by Zillsh/);
      expect(row.managed_conf).toContain('admin_passwd = ********');

      // It answers through Nginx, and admin logs in with the password shown once.
      const login = await viaNginx(instance.hostname);
      expect(login.status).toBe(200);
      expect(login.body).toContain('name="login"');
      expect(await logIn(instance, shop.adminPassword)).toBe(2);
      expect(await logIn(instance, 'not the password')).toBeNull();
      // Created as asked: no demo data.
      expect(
        await sql(
          instance.id,
          "SELECT demo FROM ir_module_module WHERE name = 'base'",
        ),
      ).toBe('f');

      // The creation's activity, in order, by who created it.
      expect(await kindsOf(instance.id, 4)).toEqual([
        'update.queued',
        'repository.attached',
        'update.started',
        'instance.created',
      ]);
      expect((await activityOf(instance.id))[3]).toMatchObject({
        link: team(`/instances/${instance.id}/updates/${shop.update.id}`),
        actor_id: ownerId,
        server_id: serverId,
        related_instance_id: null,
      });
      // The bootstrap's outcome is a server-level row.
      expect(
        await db.query(
          `SELECT kind, instance_id FROM activities WHERE server_id = $1 AND kind LIKE 'server.%'`,
          [serverId],
        ),
      ).toEqual([{ kind: 'server.bootstrap_succeeded', instance_id: null }]);
      // M14: each job records its success as a notification, naming what it
      // is about, after its own bookkeeping.
      const successes = () =>
        db.query(
          `SELECT kind, instance_id, message, link FROM notifications
           WHERE team_id = $1 AND kind IN ('server_ready', 'update_succeeded') ORDER BY created_at`,
          [teamId],
        );
      await vi.waitFor(
        async () =>
          expect(await successes()).toEqual([
            {
              kind: 'server_ready',
              instance_id: null,
              message: 'Server Box is ready',
              link: team(`/servers/${serverId}`),
            },
            {
              kind: 'update_succeeded',
              instance_id: instance.id,
              message: 'Update of sample-addons succeeded (create)',
              link: team(`/instances/${instance.id}/updates/${shop.update.id}`),
            },
          ]),
        SOON,
      );
      // Live: the instance's status changes (creating, running), and the
      // update's step signal. The throttle is 3 s; each signal waits for its
      // log write first, which adds jitter, so only a storm fails the gap.
      await vi.waitFor(
        () =>
          expect(
            changed('instance', instance.id).length,
          ).toBeGreaterThanOrEqual(2),
        SOON,
      );
      const steps = changed('update', shop.update.id);
      expect(steps.length).toBeGreaterThan(2);
      for (let i = 1; i < steps.length; i++)
        expect(steps[i].at - steps[i - 1].at).toBeGreaterThan(1000);
      expect(steps[0].event).toEqual({
        type: 'changed',
        kind: 'update',
        id: shop.update.id,
        instanceId: instance.id,
      });

      // A signed push webhook updates it to the new commit, and keeps its data.
      await sql(
        instance.id,
        "INSERT INTO ir_config_parameter (key, value) VALUES ('zill.survivor', 'yes')",
      );
      const second = fixture('commit', 'Second commit');
      const raw = JSON.stringify({
        ref: 'refs/heads/main',
        after: second,
        head_commit: { message: 'Second commit' },
      });
      const pushed = (
        await request(ctx.http)
          .post(`/webhooks/repositories/${shop.repository.id}`)
          .set('Content-Type', 'application/json')
          .set('X-GitHub-Event', 'push')
          .set(
            'X-Hub-Signature-256',
            `sha256=${createHmac('sha256', shop.repository.webhookSecret).update(raw).digest('hex')}`,
          )
          .send(raw)
          .expect(200)
      ).body as { updateId: string };
      const [{ run_id: pushRun }] = await db.query(
        'SELECT run_id FROM updates WHERE id = $1',
        [pushed.updateId],
      );
      await finished({ id: pushed.updateId, runId: pushRun }, 15);
      expect(await updateRow(pushed.updateId)).toMatchObject({
        trigger: 'push',
        database: 'keep',
        repositories: [{ id: shop.repository.id, commit: second }],
      });
      expect(
        (
          await db.query(
            'SELECT deployed_commit FROM repositories WHERE id = $1',
            [shop.repository.id],
          )
        )[0].deployed_commit,
      ).toBe(second);
      expect(await param(instance.id, 'zill.survivor')).toBe('yes');
      expect((await viaNginx(instance.hostname)).status).toBe(200);

      // Update now with a module list: base is upgraded, the module that is
      // not installed (a creation installs only base) is skipped and reported.
      const now = (
        await request(ctx.http)
          .post(team(`/instances/${instance.id}/updates`))
          .set('Cookie', owner)
          .send({ upgrade: ['base', 'zill_sample'] })
          .expect(202)
      ).body as {
        update: { id: string; runId: string };
        adminPassword?: string;
      };
      expect(now.adminPassword).toBeUndefined();
      await finished(now.update, 15);
      expect(await updateRow(now.update.id)).toMatchObject({
        trigger: 'manual',
        upgrade: ['base', 'zill_sample'],
        skipped_upgrades: ['zill_sample'],
        repositories: [{ commit: second }],
      });
      expect(await kindsOf(instance.id, 10)).toEqual([
        'update.queued',
        'repository.attached',
        'update.started',
        'instance.created',
        'update.queued',
        'update.started',
        'update.succeeded',
        'update.queued',
        'update.started',
        'update.succeeded',
      ]);
      await vi.waitFor(
        async () =>
          expect(
            (await successes())
              .filter(
                (n: { instance_id: string }) => n.instance_id === instance.id,
              )
              .map((n: { message: string }) => n.message),
          ).toEqual([
            'Update of sample-addons succeeded (create)',
            'Update of sample-addons succeeded (push)',
            'Update of sample-addons succeeded (manual)',
          ]),
        SOON,
      );

      // A copy into a second, non-production instance: neutralized, its mail caught.
      const staging = await newInstance('staging');
      await finished(staging.update, 15);
      const copy = (
        await request(ctx.http)
          .post(team(`/instances/${staging.instance.id}/copy`))
          .set('Cookie', owner)
          .send({ fromInstanceId: instance.id, upgrade: 'none' })
          .expect(202)
      ).body as { update: { id: string; runId: string } };
      await finished(copy.update, 15);
      expect(await updateRow(copy.update.id)).toMatchObject({
        trigger: 'copy',
        database: 'copy',
        copy_from_id: instance.id,
      });
      const copied = staging.instance.id;
      expect(await param(copied, 'zill.survivor')).toBe('yes');
      expect(await param(copied, 'database.is_neutralized')).toMatch(/^true$/i);
      // The source is only read: not neutralized, and its own secret kept.
      expect(await param(instance.id, 'database.is_neutralized')).toBe('');
      expect(await param(copied, 'database.secret')).not.toBe(
        await param(instance.id, 'database.secret'),
      );
      const subject = `zill-caught-${copied}`;
      const sent = await sendMail(copied, subject);
      expect(sent.exitCode, sent.stderr).toBe(0);
      await vi.waitFor(
        async () => expect(await caught(copied)).toContain(subject),
        SOON,
      );
      // The copy's success names its source, so the source's feed shows it.
      await vi.waitFor(
        async () =>
          expect(
            await db.query(
              `SELECT related_instance_id FROM activities WHERE kind = 'update.succeeded' AND instance_id = $1`,
              [copied],
            ),
          ).toEqual([{ related_instance_id: instance.id }]),
        SOON,
      );
      expect((await viaNginx(staging.instance.hostname)).status).toBe(200);

      // A first creation that fails (a deploy key the git server does not
      // know) leaves the instance failed, with no key in the log.
      const broken = await newInstance('broken', {}, { authorize: false });
      const failed = await finished(broken.update, 10, 'failed');
      expect(failed.log).toMatch(/Permission denied \(publickey\)/);
      expect(failed.log).not.toMatch(/PRIVATE KEY|b3BlbnNzaC1rZXk/);
      expect((await instanceRow(broken.instance.id)).status).toBe('failed');
      expect(
        await db.query('SELECT admin_password FROM updates WHERE id = $1', [
          broken.update.id,
        ]),
      ).toEqual([{ admin_password: null }]);
      await vi.waitFor(
        async () =>
          expect(
            await db.query(
              `SELECT message, instance_id FROM notifications WHERE team_id = $1 AND kind = 'update_failed'`,
              [teamId],
            ),
          ).toEqual([
            {
              message: 'Update of broken failed',
              instance_id: broken.instance.id,
            },
          ]),
        SOON,
      );
      expect(await kindsOf(broken.instance.id, 4)).toEqual([
        'update.queued',
        'repository.attached',
        'update.started',
        'update.failed',
      ]);
      // It got as far as its Linux user and home: the removal takes them too.
      expect(await traceOf(broken.instance.id)).toMatch(/^user\nhome/);

      // Removal deletes the instances, and leaves nothing on the server.
      const removed = [instance.id, copied, broken.instance.id];
      for (const id of removed)
        await request(ctx.http)
          .delete(team(`/instances/${id}`))
          .set('Cookie', owner)
          // Only the production one needs its name typed; the others ignore it.
          .send(id === instance.id ? { confirmName: 'sample-addons' } : {})
          .expect(202);
      const removals: { id: string }[] = await db.query(
        `SELECT id FROM runs WHERE playbook = 'instance_remove' AND server_id = $1`,
        [serverId],
      );
      expect(removals).toHaveLength(3);
      for (const r of removals) {
        const done = await settled(r.id, 5);
        expect(done.status, done.log.slice(-3000)).toBe('success');
      }
      expect(await db.query('SELECT id FROM instances')).toEqual([]);
      expect(await db.query('SELECT id FROM repositories')).toEqual([]);
      expect(await db.query('SELECT id FROM updates')).toEqual([]);
      // Activity outlives the instance it names.
      for (const id of removed) {
        await vi.waitFor(
          async () =>
            expect((await activityOf(id)).at(-1)?.kind).toBe(
              'instance.removed',
            ),
          SOON,
        );
        expect((await activityOf(id)).slice(-2)).toMatchObject([
          { kind: 'instance.removal_queued' },
          { kind: 'instance.removed', actor_id: ownerId, server_id: serverId },
        ]);
      }
      // Events carry ids, kinds and short messages: never log text, a key or the password.
      const streamed = JSON.stringify(events);
      expect(streamed).not.toMatch(/TASK \[|PLAY RECAP|PRIVATE KEY/);
      expect(streamed).not.toContain(shop.adminPassword);
      for (const id of removed) expect(await traceOf(id)).toBe('');
    },
    60 * MINUTE,
  );
});
