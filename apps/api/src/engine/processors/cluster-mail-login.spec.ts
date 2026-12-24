import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplicationContext, Logger } from '@nestjs/common';
import type { V1Deployment } from '@kubernetes/client-node';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { existsSync } from 'node:fs';
import { get as httpGet, type IncomingHttpHeaders } from 'node:http';
import { createServer, type Server } from 'node:net';
import { networkInterfaces } from 'node:os';
import { env } from 'node:process';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import {
  createTestApp,
  resetDatabase,
  sessionCookie,
} from '../../../test/app.js';
import { SETUP_TOKEN } from '../../../test/test-env.js';
import { type ClusterConfig, loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { ClusterClient } from '../cluster/cluster-client.js';
import { mailOf, partOf, refs } from '../cluster/instance-objects.js';
import { InstancePods } from '../cluster/instance-pods.js';
import { CATCHER } from '../cluster/mail-catcher.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { INSTANCE_CONFIGURE } from '../jobs.js';
import { EngineWorkersModule } from './engine-workers.module.js';
import { StaleRuns } from './stale-runs.js';

// Caught mail and login links on the cluster service, with the chart's own
// rights (T-141), of two instances. The first is made as before this task:
//   docker compose -f compose.dev.yml up -d --wait cluster s3
// Skipped without the cluster. About 15 minutes.
const MINUTE = 60_000;
const password = 'a long enough password';
vi.stubEnv('ZILL_CLUSTER_INGRESS_ANNOTATIONS', '{}');
const config = loadConfig().cluster as ClusterConfig;
const cluster = () => new ClusterClient(config).connect();
const reachable =
  existsSync(config.kubeconfig ?? '') &&
  (await cluster()
    .version()
    .then(
      () => true,
      () => false,
    ));

interface Created {
  instance: { id: string; hostname: string };
  update: { runId: string };
}
interface Mail {
  id: string;
  subject: string;
}

/** A page through the Ingress. The address is the URL's own but for the host. */
const page = (hostname: string, path: string, cookie = '') =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>(
    (resolve, reject) =>
      httpGet(
        {
          host: 'cluster',
          path,
          headers: { Host: hostname, Cookie: cookie },
          timeout: 30_000,
        },
        (res) => {
          let body = '';
          res.on('data', (chunk: Buffer) => (body += chunk.toString()));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body,
            }),
          );
        },
      )
        .on('timeout', function (this: { destroy(e: Error): void }) {
          this.destroy(new Error('timeout'));
        })
        .on('error', reject),
  );

describe.runIf(reachable)('mail and login links in the cluster', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;
  let serverId: string;
  let shop: Created['instance'];
  let other: Created['instance'];
  /** What the API and the engine logged, and what Odoo's and Nginx's pods did. */
  const said: string[] = [];
  /** Login links' tokens, and what the messages say. */
  const secrets: string[] = [];
  /** A mail server of the test's own, that notes who connects. */
  const mail: Server[] = [];
  const connections: number[] = [];
  const here = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && a.family === 'IPv4' && !a.internal)!.address;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const get = (path: string) =>
    request(ctx.http).get(team(path)).set('Cookie', owner);
  const post = async (path: string, body: object = {}, status = 202) =>
    (
      await request(ctx.http)
        .post(team(path))
        .set('Cookie', owner)
        .send(body)
        .expect(status)
    ).body;
  const insertRun = async (playbook: string, status: string) =>
    (
      await db.query(
        'INSERT INTO runs (server_id, playbook, status) VALUES ($1, $2, $3) RETURNING id',
        [serverId, playbook, status],
      )
    )[0].id as string;
  const ended = async (runId: string, status = 'success') => {
    const read = async () =>
      (
        await db.query('SELECT status, log FROM runs WHERE id = $1', [runId])
      )[0];
    await vi.waitFor(
      async () =>
        expect(['success', 'failed']).toContain((await read()).status),
      { timeout: 12 * MINUTE, interval: 500 },
    );
    const run = (await read()) as { status: string; log: string };
    expect(run.status, run.log.slice(-3000)).toBe(status);
    return run.log;
  };
  const create = async (name: string) => {
    const { instance, update } = (await post(
      '/instances',
      { name, odooVersion: '17.0', serverId },
      201,
    )) as Created;
    return { instance, log: await ended(update.runId) };
  };
  const production = async (on: boolean) => {
    await request(ctx.http)
      .patch(team(`/instances/${shop.id}`))
      .set('Cookie', owner)
      .send({ production: on })
      .expect(200);
    const [{ run_id }] = await db.query(
      `SELECT run_id FROM updates WHERE instance_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [shop.id],
    );
    await ended(run_id as string);
  };
  const restart = async (id: string) =>
    ended((await post(`/instances/${id}/restart`)).runId as string);
  const databaseName = async (id: string) =>
    (
      await db.query('SELECT database_name FROM instances WHERE id = $1', [id])
    )[0].database_name as string | null;
  const inPod = async (id: string, ...command: string[]) =>
    ctx.app
      .get(InstancePods)
      .run({ id, databaseName: await databaseName(id) }, command, {
        timeoutMs: 2 * MINUTE,
      });
  const mode = async (id: string) =>
    mailOf((await cluster().get<V1Deployment>(refs(id).odoo))!);
  const podName = async (id: string) =>
    (await cluster().pods(partOf(id, 'odoo'))).find(
      ({ metadata }) => !metadata?.deletionTimestamp,
    )?.metadata?.name;
  /** Whether a pod reaches this address, around anything Python may guard. */
  const reaches = async (id: string, host: string, port: number) =>
    (
      await inPod(
        id,
        '/release/venv/bin/python',
        '-Ic',
        `import socket; socket.create_connection((${JSON.stringify(host)}, ${port}), 4)`,
      )
    ).exitCode === 0;
  /** Sends a mail as Odoo does: to odoo.conf's server, or one its database names. */
  const send = async (id: string, subject: string, server = '') => {
    secrets.push(`${subject} body`);
    const script = [
      "server = env['ir.mail_server']",
      server &&
        `server.create({'name': 'Real', 'smtp_host': '${server}', 'smtp_port': 25, 'smtp_encryption': 'none'})`,
      `message = server.build_email('odoo@example.test', ['someone@example.test'], '${subject}', '${subject} body')`,
      'server.send_email(message)',
      "print('SENT')",
    ]
      .filter(Boolean)
      .join('\n');
    const { stdout, stderr } = await inPod(
      id,
      'bash',
      '-c',
      `echo ${Buffer.from(`${script}\n`).toString('base64')} | base64 -d | /release/venv/bin/python /release/odoo/odoo-bin shell -c /tmp/odoo.conf --no-http --log-level=error`,
    );
    return { sent: /^SENT$/m.test(stdout), printed: stdout + stderr };
  };
  const mails = async (id: string) =>
    (await get(`/instances/${id}/mail`).expect(200)).body as Mail[];
  const subjects = async (id: string) =>
    (await mails(id)).map(({ subject }) => subject);
  /** What the pods have logged so far: a run replaces them. */
  const collect = async (id: string) => {
    for (const part of ['odoo', 'nginx'])
      for (const { metadata, status } of await cluster().pods(partOf(id, part)))
        if (status?.phase === 'Running')
          said.push(await cluster().logs(metadata!.name!, { container: part }));
  };
  const link = async (id: string) => {
    const { url } = (await post(
      `/instances/${id}/login-links`,
      { login: 'admin' },
      200,
    )) as { url: string };
    const { host, pathname, search, searchParams } = new URL(url);
    secrets.push(searchParams.get('token')!);
    return { host, path: `${pathname}${search}` };
  };
  /** Opens a link twice at once, and once more: one of these logs in. */
  const logsInOnce = async ({ id, hostname }: Created['instance']) => {
    // Nginx takes a few seconds to know a pod that came after a Stop.
    await vi.waitFor(
      async () => expect((await page(hostname, '/web/login')).status).toBe(200),
      { timeout: 30_000, interval: 500 },
    );
    const { host, path } = await link(id);
    const both = await Promise.all([page(host, path), page(host, path)]);
    const [first, second] = both.sort((a, b) => a.status - b.status);
    expect(first.status, first.body).toBe(303);
    expect(new URL(first.headers.location!, `http://${host}`).pathname).toBe(
      '/web',
    );
    expect(second.status).toBe(403);
    expect((await page(host, path)).status).toBe(403);
    const cookie = first.headers['set-cookie']!.map(
      (c) => c.split(';')[0],
    ).join('; ');
    expect((await page(host, '/web', cookie)).status).toBe(200);
    expect((await page(host, '/web')).status).toBe(303); // to the login page
  };

  beforeAll(async () => {
    for (const level of ['log', 'warn', 'error'] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation((...parts) => {
        said.push(parts.map(String).join(' '));
      });
    for (const port of [25, 1025]) {
      const server = createServer((socket) => {
        connections.push(port);
        socket.on('error', () => {});
        socket.end('554 This test takes no mail\r\n');
      });
      await new Promise<void>((resolve) => server.listen(port, resolve));
      mail.push(server);
    }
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
    [{ id: serverId }] = await db.query(
      `INSERT INTO servers (team_id, name, kind, status, facts) VALUES ($1, 'K8s', 'cluster', 'ready', '{"lock": "ok"}') RETURNING id`,
      [teamId],
    );
    await post(
      '/backup-storages',
      {
        name: 'Backups',
        kind: 's3',
        s3: {
          endpoint: env.ZILL_DEV_S3_ENDPOINT,
          region: env.ZILL_DEV_S3_REGION,
          bucket: env.ZILL_DEV_S3_BUCKET,
          accessKey: env.ZILL_DEV_S3_ACCESS_KEY,
          secretKey: env.ZILL_DEV_S3_SECRET_KEY,
          prefix: `t141-${Date.now()}`,
        },
      },
      201,
    );
  }, 2 * MINUTE);

  afterAll(async () => {
    for (const instance of [shop, other])
      if (instance) {
        const { runId } = (
          await request(ctx.http)
            .delete(team(`/instances/${instance.id}`))
            .set('Cookie', owner)
            .send({})
        ).body as { runId?: string };
        if (runId) await ended(runId);
      }
    vi.restoreAllMocks();
    for (const server of mail) server.close();
    await workers?.close();
    await ctx?.app.close();
  }, 5 * MINUTE);

  it(
    'one made without a catcher sends nothing, and is caught after its next run',
    async () => {
      // An instance from before this task: the engine finds no catcher, so
      // its pod has the guard in Python.
      const { name } = CATCHER;
      CATCHER.name = 'zillsh-no-catcher';
      const made = await create('shop').finally(() => (CATCHER.name = name));
      shop = made.instance;
      expect(made.log).toMatch(
        /\[WARNING\]: this cluster has no mail catcher, so shop can't send any mail/,
      );
      await db.query('UPDATE instances SET login_ready = false');
      // Its data were copied, too: Odoo's neutralize left this.
      await inPod(
        shop.id,
        'psql',
        '-qc',
        "INSERT INTO ir_mail_server (name, smtp_port, smtp_host, smtp_encryption, active, smtp_authentication) VALUES ('neutralization - disable emails', 1025, 'invalid', 'none', true, 'login')",
      );
      expect(await mode(shop.id)).toBe('blocked');
      expect(await reaches(shop.id, here, 25)).toBe(false);
      for (const server of ['', here]) {
        const { sent, printed } = await send(shop.id, 'Too early', server);
        expect(sent).toBe(false);
        expect(printed).toContain('not marked Production');
      }
      expect(connections).toEqual([]);
      expect(await mails(shop.id)).toEqual([]);

      // Settings that are undone leave the pod, and what keeps its mail in.
      const pod = await podName(shop.id);
      const bad = await insertRun('instance_configure', 'queued');
      const [{ id: versionId }] = await db.query(
        `INSERT INTO settings_versions (instance_id, kind, text, status, run_id)
         VALUES ($1, 'odoo_conf', $2, 'pending', $3) RETURNING id`,
        [shop.id, workers.get(SecretBox).encrypt('workers = abc\n'), bad],
      );
      await queue.add(
        INSTANCE_CONFIGURE,
        { versionId, runId: bad },
        { jobId: bad },
      );
      expect(await ended(bad, 'failed')).toContain(
        'The previous settings were restored',
      );
      expect(await podName(shop.id)).toBe(pod);
      expect(await mode(shop.id)).toBe('blocked');
      expect(await cluster().get(refs(shop.id).mailGuard)).not.toBeNull();
      expect(await reaches(shop.id, here, 25)).toBe(false);

      await restart(shop.id);
      expect(await mode(shop.id)).toBe('caught');
      expect(await cluster().get(refs(shop.id).mailGuard)).toBeNull();
      expect((await send(shop.id, 'First caught')).printed).toMatch(/^SENT$/m);
      const [message, ...more] = await mails(shop.id);
      expect(more).toEqual([]);
      expect(message.subject).toBe('First caught');
      const { body } = await get(
        `/instances/${shop.id}/mail/${message.id}`,
      ).expect(200);
      expect(JSON.stringify(body)).toContain('First caught body');
    },
    20 * MINUTE,
  );

  it(
    'a switch of Production that was cut off leaves no pod that sends off production',
    async () => {
      const cutOff = async () => {
        const run = await insertRun('instance_deploy', 'running');
        await db.query(
          `INSERT INTO updates (instance_id, run_id, trigger, upgrade, database, repositories)
           VALUES ($1, $2, 'production', '"none"', 'keep', '[]')`,
          [shop.id, run],
        );
        await workers.get(StaleRuns).onApplicationBootstrap();
        await ended(run, 'failed');
      };
      const record = (production: boolean) =>
        db.query('UPDATE instances SET production = $2 WHERE id = $1', [
          shop.id,
          production,
        ]);
      // On: the network rule is gone, and the pod whose mail is caught still runs.
      const pod = await podName(shop.id);
      await record(true);
      await cluster().delete(refs(shop.id).mail);
      await cutOff();
      await vi.waitFor(
        async () =>
          expect(await cluster().get(refs(shop.id).mail)).not.toBeNull(),
        { timeout: MINUTE, interval: 500 },
      );
      expect(await podName(shop.id)).toBe(pod);
      expect(await mode(shop.id)).toBe('caught');

      // Off: the record says so, and the pod still sends.
      await restart(shop.id);
      expect(await mode(shop.id)).toBe('sent');
      await record(false);
      await cutOff();
      await vi.waitFor(
        async () => {
          expect(await mode(shop.id)).toBe('caught');
          expect(await cluster().get(refs(shop.id).mail)).not.toBeNull();
          expect((await page(shop.hostname, '/web/login')).status).toBe(200);
          expect(await reaches(shop.id, here, 25)).toBe(false);
        },
        { timeout: 3 * MINUTE, interval: 2000 },
      );
    },
    6 * MINUTE,
  );

  it(
    "another instance's mail isn't found, and none leaves around the catcher",
    async () => {
      other = (await create('other')).instance;
      expect(await mode(other.id)).toBe('caught');
      expect((await send(other.id, 'Of the other')).sent).toBe(true);
      const [theirs] = await mails(other.id);
      expect(theirs.subject).toBe('Of the other');
      expect(await subjects(shop.id)).toEqual(['First caught']);
      const refused = await get(
        `/instances/${shop.id}/mail/${theirs.id}`,
      ).expect(404);
      expect(refused.body.message).toBe('Message not found');

      // Straight to a mail server, and through one its database names.
      for (const port of [25, 1025])
        expect(await reaches(other.id, here, port)).toBe(false);
      expect(await reaches(other.id, CATCHER.name, 1025)).toBe(true);
      expect(await reaches(other.id, CATCHER.name, 8025)).toBe(false);
      expect((await send(other.id, 'Outside', here)).sent).toBe(false);
      expect(connections).toEqual([]);
      expect(await subjects(other.id)).toEqual(['Of the other']);
    },
    15 * MINUTE,
  );

  it(
    'Production switches both ways',
    async () => {
      await production(true);
      expect(await mode(shop.id)).toBe('sent');
      expect(await cluster().get(refs(shop.id).mail)).toBeNull();
      expect(await reaches(shop.id, here, 25)).toBe(true);
      connections.length = 0;
      await send(shop.id, 'For real', here);
      expect(connections).toEqual([25]);
      await get(`/instances/${shop.id}/mail`).expect(404);

      await production(false);
      expect(await mode(shop.id)).toBe('caught');
      expect(await reaches(shop.id, here, 25)).toBe(false);
      expect((await send(shop.id, 'Caught again')).sent).toBe(true);
      expect(await subjects(shop.id)).toEqual(['Caught again', 'First caught']);
    },
    15 * MINUTE,
  );

  it(
    'a login link logs in once, also after a restore changed the database',
    async () => {
      const users = async () =>
        (await get(`/instances/${shop.id}/odoo-users`).expect(200)).body.users;
      expect(await users()).toContainEqual(
        expect.objectContaining({ login: 'admin', kind: 'internal' }),
      );
      await logsInOnce(shop);
      await collect(shop.id);

      const backup = (await post(`/instances/${shop.id}/backups`)) as {
        id: string;
        runId: string;
      };
      await ended(backup.runId);
      await vi.waitFor(async () => {
        const [row] = await db.query(
          'SELECT status FROM backups WHERE id = $1',
          [backup.id],
        );
        expect(row.status).toBe('success');
      });
      const before = await databaseName(shop.id);
      const restore = (await post(`/backups/${backup.id}/restore`, {
        instanceId: shop.id,
        confirm: shop.hostname,
      })) as { runId: string };
      // What the Job that neutralizes is told.
      const told = vi.waitFor(
        async () => {
          const inputs = (
            await cluster().list('v1', 'ConfigMap', partOf(shop.id, 'job'))
          ).map((object) => JSON.stringify(object));
          expect(
            inputs.some((input) => input.includes('\\"mail_catcher\\":true')),
          ).toBe(true);
        },
        { timeout: 5 * MINUTE, interval: 200 },
      );
      await ended(restore.runId);
      await told;
      const now = await databaseName(shop.id);
      expect(now).not.toBe(before);
      expect(now).toMatch(/^zill_\w{8}_\w{8}$/);

      expect(await users()).toHaveLength(1);
      await logsInOnce(shop);
      // Neutralized by the restore, and still caught.
      expect((await send(shop.id, 'After the restore')).sent).toBe(true);
      expect((await subjects(shop.id))[0]).toBe('After the restore');
      await collect(shop.id);
    },
    15 * MINUTE,
  );

  it(
    'stopped, it has no users to read; and no token or message is anywhere',
    async () => {
      const { host, path } = await link(shop.id); // never used
      await ended((await post(`/instances/${shop.id}/stop`)).runId as string);
      await vi.waitFor(async () => {
        const [row] = await db.query(
          'SELECT status FROM instances WHERE id = $1',
          [shop.id],
        );
        expect(row.status).toBe('stopped');
      });
      const refused = await get(`/instances/${shop.id}/odoo-users`).expect(409);
      expect(refused.body).toMatchObject({
        code: 'stopped',
        message: 'Start the instance first',
      });
      await vi.waitFor(
        async () => expect((await page(host, path)).status).toBe(503),
        { timeout: MINUTE, interval: 1000 },
      );
      // A Stop replaces Nginx's pod, so for a moment two may run, and a line can
      // take a moment to reach its log: ask again until any of them has it.
      const logged = (path: string) =>
        vi.waitFor(
          async () => {
            await page(host, path);
            const before = said.length;
            await collect(shop.id);
            expect(said.slice(before).join('\n')).toContain(path);
          },
          { timeout: MINUTE, interval: 1000 },
        );
      await logged('/stopped');
      expect((await page(host, path)).status).toBe(503);
      await logged('/seen-in-the-log');

      expect(said.join('\n')).toContain('Zillsh login link used');
      const table = async (name: string) =>
        JSON.stringify(await db.query(`SELECT * FROM ${name}`));
      const places = {
        'a log': said.join('\n'),
        'the runs': await table('runs'),
        'the activity': await table('activities'),
        'the notifications': await table('notifications'),
        'the jobs': JSON.stringify(await queue.getJobs()),
      };
      expect(places['the activity']).toContain('instance.logged_in');
      expect(secrets.length).toBeGreaterThan(8);
      for (const [place, text] of Object.entries(places))
        for (const secret of secrets)
          expect(text.includes(secret), `${secret} in ${place}`).toBe(false);
    },
    5 * MINUTE,
  );
});
