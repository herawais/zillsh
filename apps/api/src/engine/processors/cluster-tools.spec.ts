import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplicationContext, Logger } from '@nestjs/common';
import type { KubernetesObject } from '@kubernetes/client-node';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { existsSync } from 'node:fs';
import type { Readable } from 'node:stream';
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
import { partOf, refs } from '../cluster/instance-objects.js';
import { InstancePods } from '../cluster/instance-pods.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SizesCollector } from '../metrics/sizes-collector.js';
import { EngineWorkersModule } from './engine-workers.module.js';

// Seeing into an instance on the cluster service, with the chart's own rights
// (T-140): its log, a shell, its metrics and sizes.
//   docker compose -f compose.dev.yml up -d --wait cluster
// Skipped without the cluster. About 7 minutes.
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
const b64 = (text: string) => Buffer.from(text).toString('base64');

describe.runIf(reachable)('the tools of an instance in the cluster', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let owner: string;
  let developer: string;
  let teamId: string;
  let id: string;
  let secret: string;
  /** Everything the API and the engine logged, and what the API answered. */
  const said: string[] = [];

  const path = (rest = '') => `/teams/${teamId}/instances/${id}${rest}`;
  const get = async (rest: string, cookie = developer) => {
    const res = await request(ctx.http)
      .get(path(rest))
      .set('Cookie', cookie)
      .expect(200);
    said.push(res.text);
    return res;
  };
  const post = (rest: string, body: object = {}, cookie = owner) =>
    request(ctx.http).post(path(rest)).set('Cookie', cookie).send(body);
  const log = async (query = '') =>
    (await get(`/log${query}`)).body as {
      lines: string[];
      cursor: string | null;
      pods: string[];
    };
  const ended = async (runId: string) => {
    await vi.waitFor(
      async () => {
        const [run] = await db.query('SELECT status FROM runs WHERE id = $1', [
          runId,
        ]);
        expect(['success', 'failed']).toContain(run.status);
      },
      { timeout: 12 * MINUTE, interval: 500 },
    );
    const [run] = await db.query('SELECT status, log FROM runs WHERE id = $1', [
      runId,
    ]);
    expect(run.status, (run.log as string).slice(-3000)).toBe('success');
  };
  const pods = async () =>
    (await cluster().pods(partOf(id, 'odoo'))).filter(
      ({ metadata }) => !metadata?.deletionTimestamp,
    );
  const inPod = (...command: string[]) =>
    ctx.app.get(InstancePods).run({ id, databaseName: null }, command);

  beforeAll(async () => {
    for (const level of ['log', 'warn', 'error'] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation((...parts) => {
        said.push(parts.map(String).join(' '));
      });
    ctx = await createTestApp();
    db = ctx.dataSource;
    const queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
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
    const team = await request(ctx.http)
      .post('/teams')
      .set('Cookie', owner)
      .send({ name: 'Ops' });
    teamId = team.body.id;
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
    const invite = await request(ctx.http)
      .post(`/teams/${teamId}/invites`)
      .set('Cookie', owner)
      .send({ role: 'developer' });
    developer = sessionCookie(
      await request(ctx.http)
        .post(`/invites/${invite.body.token}/accept`)
        .send({ name: 'Dev', email: 'dev@example.test', password }),
    );
    const [{ id: serverId }] = await db.query(
      `INSERT INTO servers (team_id, name, kind, status) VALUES ($1, 'K8s', 'cluster', 'ready') RETURNING id`,
      [teamId],
    );
    const created = await request(ctx.http)
      .post(`/teams/${teamId}/instances`)
      .set('Cookie', owner)
      .send({ name: 'shop', odooVersion: '17.0', serverId })
      .expect(201);
    id = created.body.instance.id;
    await ended(created.body.update.runId);
    const made = await cluster().get<
      KubernetesObject & { data: Record<string, string> }
    >(refs(id).password);
    secret = Buffer.from(made!.data.password, 'base64').toString('utf8');
  }, 15 * MINUTE);

  afterAll(async () => {
    if (id) {
      const removed = await request(ctx.http)
        .delete(path())
        .set('Cookie', owner)
        .send({});
      if (removed.body.runId) await ended(removed.body.runId as string);
    }
    vi.restoreAllMocks();
    await workers?.close();
    await ctx?.app.close();
  }, 5 * MINUTE);

  /** What Kubernetes has of the log, by itself, as the API shows it. */
  const kept = async () => {
    const [pod] = await pods();
    const name = pod.metadata!.name!;
    const text = await cluster().logs(name, { container: 'odoo' });
    return text
      .split('\n')
      .slice(0, -1)
      .map((line) => `${name} odoo[1]: ${line}`);
  };
  /** Without the time in front. */
  const bare = (lines: string[]) =>
    lines.map((l) => l.slice(l.indexOf(' ') + 1));

  it(
    'its log: pages with no line twice and none missing, a search, the download',
    async () => {
      // Odoo has said little yet: 300 lines at once into its own output, and one
      // that Kubernetes keeps in pieces.
      const wrote = await inPod(
        'bash',
        '-c',
        `{ for i in {1..300}; do echo "burst $i"; done; printf 'x%.0s' {1..40000}; echo; } > /proc/1/fd/2`,
      );
      expect(wrote.stderr).toBe('');
      const newest = await log('?lines=20');
      const [pod] = await pods();
      expect(newest.pods).toEqual([pod.metadata!.name]);
      expect(newest.lines).toHaveLength(20);
      expect(newest.lines[0]).toMatch(
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00 zill-\w{8}-odoo-\S+ odoo\[1\]: /,
      );
      const all = [...newest.lines];
      let { cursor } = newest;
      let read = 1;
      for (; cursor; read++) {
        const page = await log(
          `?lines=20&before=${encodeURIComponent(cursor)}`,
        );
        all.unshift(...page.lines);
        cursor = page.cursor;
      }
      expect(read).toBeGreaterThan(15);
      expect(all.some((line) => line.length > 40_000)).toBe(true);
      // The log may have grown since; nothing before that differs.
      expect(bare(all)).toEqual((await kept()).slice(0, all.length));

      const found = await log('?lines=2000&grep=modules');
      expect(found.lines.length).toBeGreaterThan(2);
      expect(bare(found.lines)).toEqual(
        (await kept()).filter((line) =>
          line.slice(line.indexOf(']: ')).toLowerCase().includes('modules'),
        ),
      );
      // Plain text: no pattern can hold up Zillsh.
      const started = performance.now();
      expect(
        (await log(`?grep=${encodeURIComponent('(.*)*(.*)*(.*)*$x')}`)).lines,
      ).toEqual([]);
      expect(performance.now() - started).toBeLessThan(3000);

      const file = await get('/log/download?range=1h');
      expect(file.headers['content-disposition']).toBe(
        'attachment; filename="shop-1h.log"',
      );
      const lines = file.text.split('\n').slice(0, -1);
      expect(lines.length).toBeGreaterThanOrEqual(all.length);
      expect(bare(lines)).toEqual((await kept()).slice(0, lines.length));
    },
    2 * MINUTE,
  );

  it(
    "a restarted container's last log is still there",
    async () => {
      const before = (await log('?lines=2000')).lines;
      await inPod('bash', '-c', 'kill 1');
      await vi.waitFor(
        async () => {
          const [pod] = await pods();
          const [status] = pod.status!.containerStatuses!;
          expect(status.restartCount).toBe(1);
          expect(status.ready).toBe(true);
        },
        { timeout: 3 * MINUTE, interval: 1000 },
      );
      const { lines } = await log('?lines=2000');
      expect(lines.slice(0, before.length)).toEqual(before);
      expect(lines.length).toBeGreaterThan(before.length + 5);
    },
    4 * MINUTE,
  );

  it(
    'its metrics, minute by minute, and its sizes',
    async () => {
      // The engine's own schedule reads them.
      const metrics = async () =>
        (await get('/metrics?range=1h')).body as {
          memoryUsed: number;
          cpu: number | null;
        }[];
      await vi.waitFor(
        async () =>
          expect((await metrics()).some(({ cpu }) => cpu !== null)).toBe(true),
        { timeout: 4 * MINUTE, interval: 3000 },
      );
      for (const { memoryUsed, cpu } of await metrics()) {
        expect(memoryUsed).toBeGreaterThan(50e6);
        expect(memoryUsed).toBeLessThan(2 * 1024 ** 3);
        expect(cpu ?? 0).toBeGreaterThanOrEqual(0);
        expect(cpu ?? 0).toBeLessThan(16);
      }
      const card = (await get('')).body.instance ?? (await get('')).body;
      expect(card).toMatchObject({
        metricsAvailable: true,
        supports: { logs: true, shell: true, metrics: true, sizes: true },
        memoryUsed: expect.any(Number),
      });

      const sizes = workers.get(SizesCollector);
      const day = async () =>
        (await db.query('SELECT * FROM instance_sizes')) as {
          database_bytes: string;
          filestore_bytes: string;
        }[];
      await db.query('DELETE FROM instance_sizes');
      // By the name its record says: there is no such database.
      await db.query('UPDATE instances SET database_name = $1', [
        `zill_${id}_0badc0de`,
      ]);
      await sizes.collectAll();
      expect(await day()).toEqual([]);
      await db.query('UPDATE instances SET database_name = NULL');
      await sizes.collectAll();
      const [size] = await day();
      const database = await inPod(
        'psql',
        '-Atc',
        `SELECT pg_database_size('zill_${id}')`,
      );
      const files = await inPod('du', '-sb', `/data/filestore/zill_${id}`);
      // Odoo writes a little all the time.
      expect(Number(size.database_bytes)).toBeGreaterThan(5e6);
      expect(
        Math.abs(Number(size.database_bytes) - Number(database.stdout)),
      ).toBeLessThan(1e6);
      expect(Number(size.filestore_bytes)).toBe(
        Number.parseInt(files.stdout, 10),
      );
      expect(Number(size.filestore_bytes)).toBeGreaterThan(0);
    },
    6 * MINUTE,
  );

  it(
    "a shell as Odoo's own user, that ends with its pod",
    async () => {
      const open = async () =>
        (await post('/shell', { cols: 100, rows: 30 }, developer).expect(201))
          .body.sessionId as string;
      const session = await open();
      const closed = await open();
      /** What a shell printed so far; with `end`, all of it once it has ended. */
      const output = (of: string) =>
        new Promise<{ text: string; ended: boolean }>((resolve, reject) => {
          let events = '';
          request(ctx.http)
            .get(path(`/shell/${of}/output`))
            .set('Cookie', developer)
            .buffer(false)
            .parse((res, done) => {
              const finish = () => {
                (res as unknown as Readable).destroy();
                const printed = [...events.matchAll(/"data":"([^"]*)"/g)]
                  .map(([, data]) => Buffer.from(data, 'base64').toString())
                  .join('');
                resolve({
                  text: printed,
                  ended: events.includes('event: end'),
                });
                done(null, null);
              };
              res.on('data', (chunk: Buffer) => (events += chunk.toString()));
              res.on('end', finish);
              setTimeout(finish, 500);
            })
            .end((error) => error && reject(error as Error));
        });
      const type = (of: string, text: string) =>
        post(`/shell/${of}/input`, { data: b64(text) }, developer);

      // Another user, an owner too, has no such shell.
      await request(ctx.http)
        .get(path(`/shell/${session}/output`))
        .set('Cookie', owner)
        .expect(404);
      await post(`/shell/${session}/input`, { data: b64('id\n') }).expect(404);

      await type(
        session,
        'id; stty size; touch /release/x; psql -Atc "SELECT \'in \' || current_database()"; echo done-$((40+2))\n',
      ).expect(204);
      await vi.waitFor(
        async () => expect((await output(session)).text).toContain('done-42'),
        { timeout: 20_000, interval: 500 },
      );
      const { text } = await output(session);
      said.push(text);
      expect(text).toContain('uid=1000(odoo) gid=1000(odoo)');
      expect(text).toContain('30 100');
      expect(text).toContain(
        "touch: cannot touch '/release/x': Read-only file system",
      );
      expect(text).toContain(`in zill_${id}`);

      // Closed, it leaves nothing running in the pod, not even what it started.
      await type(closed, 'sleep 4321\n').expect(204);
      const running = async () => (await inPod('ps', '-eo', 'args')).stdout;
      await vi.waitFor(async () =>
        expect(await running()).toMatch(/^sleep 4321/m),
      );
      said.push(await running()); // no password among the arguments
      await request(ctx.http)
        .delete(path(`/shell/${closed}`))
        .set('Cookie', developer)
        .expect(204);
      await vi.waitFor(
        async () => expect(await running()).not.toMatch(/^sleep 4321/m),
        { timeout: 10_000, interval: 500 },
      );
      expect((await output(closed)).ended).toBe(true);
      expect((await output(session)).ended).toBe(false);

      // A restart replaces its pod: the shell ends, and the log starts anew.
      const [{ metadata: old }] = await pods();
      await ended((await post('/restart').expect(202)).body.runId as string);
      await vi.waitFor(
        async () => expect((await output(session)).ended).toBe(true),
        { timeout: MINUTE, interval: 1000 },
      );
      await type(session, 'id\n').expect(409);
      await vi.waitFor(
        async () => expect((await log()).pods).not.toContain(old!.name),
        { timeout: MINUTE, interval: 1000 },
      );
      expect((await log('?lines=2000')).lines.join('\n')).not.toContain(
        old!.name,
      );
    },
    5 * MINUTE,
  );

  it(
    'stopped: no log, no shell, no size, and no secret anywhere',
    async () => {
      await ended((await post('/stop').expect(202)).body.runId as string);
      await vi.waitFor(
        async () =>
          expect(await log()).toEqual({ lines: [], cursor: null, pods: [] }),
        { timeout: MINUTE, interval: 1000 },
      );
      const refused = await post('/shell').expect(409);
      expect(refused.body.code).toBe('stopped');
      await db.query('DELETE FROM instance_sizes');
      await workers.get(SizesCollector).collectAll();
      expect(await db.query('SELECT 1 FROM instance_sizes')).toEqual([]);

      expect(secret.length).toBeGreaterThan(20);
      const places = {
        'an answer or a log line': said.join('\n'),
        'the runs': JSON.stringify(await db.query('SELECT * FROM runs')),
        'the activity': JSON.stringify(
          await db.query('SELECT * FROM activities'),
        ),
        'the notifications': JSON.stringify(
          await db.query('SELECT * FROM notifications'),
        ),
      };
      for (const [place, text] of Object.entries(places))
        expect(text.includes(secret), `the password in ${place}`).toBe(false);
    },
    3 * MINUTE,
  );
});
