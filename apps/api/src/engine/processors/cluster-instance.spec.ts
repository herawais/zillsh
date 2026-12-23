import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import {
  Exec,
  KubeConfig,
  type KubernetesObject,
  type V1Deployment,
  type V1Pod,
  type V1PodSpec,
} from '@kubernetes/client-node';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { existsSync } from 'node:fs';
import { get } from 'node:http';
import { createServer, type Server } from 'node:net';
import { networkInterfaces } from 'node:os';
import { Readable, Writable } from 'node:stream';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import {
  createTestApp,
  resetDatabase,
  sessionCookie,
} from '../../../test/app.js';
import { SETUP_TOKEN } from '../../../test/test-env.js';
import { fixture } from '../../../test/testserver.js';
import { type ClusterConfig, loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ClusterClient } from '../cluster/cluster-client.js';
import {
  InstanceObjects,
  KINDS,
  labelsOf,
  partOf,
  refs,
  RUN,
} from '../cluster/instance-objects.js';
import { restrictedPod, runJob } from '../cluster/pods.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { INSTANCE_CONFIGURE } from '../jobs.js';
import { EngineWorkersModule } from './engine-workers.module.js';
import { StaleRuns } from './stale-runs.js';

// An instance's whole life on the cluster service, with the chart's own
// rights, from the API to its pods (T-133), beside a second one:
//   docker compose -f compose.dev.yml up -d --wait cluster testserver
// Skipped without the cluster. About 15 minutes.
const MINUTE = 60_000;
const FIRST_COMMIT = 'c523b2815122a0d4a111e7fd033b1a567903192c';
const password = 'a long enough password';
// Without an issuer, so without HTTPS: cluster-domains.spec.ts has that.
vi.stubEnv('ZILL_CLUSTER_INGRESS_ANNOTATIONS', '{}');
const config = loadConfig().cluster as ClusterConfig;
const kubeconfig = config.kubeconfig ?? '';
const cluster = () => new ClusterClient(config).connect();
const reachable =
  existsSync(kubeconfig) &&
  (await cluster()
    .version()
    .then(
      () => true,
      () => false,
    ));

interface RunRow {
  status: string;
  log: string;
  result: Record<string, unknown> | null;
}
interface Created {
  instance: { id: string; hostname: string };
  update: { id: string; runId: string };
  adminPassword: string;
}

/** A page through the Ingress, by host name. */
const page = (hostname: string, path = '/web/login') =>
  new Promise<{ status: number; body: string }>((resolve, reject) =>
    get(
      { host: 'cluster', path, headers: { Host: hostname }, timeout: 10_000 },
      (res) => {
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    )
      .on('timeout', function (this: { destroy(e: Error): void }) {
        this.destroy(new Error('timeout'));
      })
      .on('error', reject),
  );

describe.runIf(reachable)('an instance in the cluster', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;
  let serverId: string;
  /** What must be nowhere but in Secrets, and everything seen in the cluster besides those. */
  const secrets = new Set<string>();
  const seen = new Set<string>();
  let watching = true;
  let watcher: Promise<void>;
  const times: Record<string, string> = {};
  /** A mail server that notes who connects, on each of these ports. */
  const MAIL_PORTS = [25, 465, 587, 2525, 2526];
  const mail: Server[] = [];
  const connections: number[] = [];

  const team = (path: string) => `/teams/${teamId}${path}`;
  const post = async (path: string, body: object = {}, status = 202) =>
    (
      await request(ctx.http)
        .post(team(path))
        .set('Cookie', owner)
        .send(body)
        .expect(status)
    ).body;
  const settled = async (runId: string, minutes = 12): Promise<RunRow> => {
    const deadline = performance.now() + minutes * MINUTE;
    let row: RunRow;
    do {
      await new Promise((r) => setTimeout(r, 500));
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
  /** Waits for a run, expects its status, and notes how long it took. */
  const ended = async (what: string, runId: string, status = 'success') => {
    const row = await settled(runId);
    expect(row.status, `${what}\n${row.log.slice(-4000)}`).toBe(status);
    const [{ seconds }] = await db.query(
      'SELECT round(extract(epoch FROM finished_at - started_at)) AS seconds FROM runs WHERE id = $1',
      [runId],
    );
    times[what] = `${seconds} s`;
    return row;
  };
  const instanceRow = async (id: string) =>
    (
      await db.query(
        'SELECT status, current_update_id, managed_conf, cluster FROM instances WHERE id = $1',
        [id],
      )
    )[0] as
      | {
          status: string;
          managed_conf: string;
          cluster: { release: string; odooCommit: string };
        }
      | undefined;
  /** The instance's pods that aren't stopping. */
  const pods = async (id: string, part: string) =>
    (await cluster().pods(partOf(id, part))).filter(
      ({ metadata }) => !metadata?.deletionTimestamp,
    );
  const names = (list: V1Pod[]) => list.map(({ metadata }) => metadata!.name);

  /** Waits for a page: an Ingress controller notices new pods a few seconds later. */
  const answers = async (hostname: string, status: number) => {
    let last = { status: 0, body: '' };
    await vi.waitFor(
      async () => {
        last = await page(hostname);
        expect(last.status).toBe(status);
      },
      { timeout: 30_000, interval: 500 },
    );
    return last;
  };

  /** Runs a command in a pod. What it printed; its failure is in `ok`. */
  const inPod = async (
    pod: string,
    container: string,
    command: string[],
    input = '',
  ) => {
    const kube = new KubeConfig();
    kube.loadFromFile(kubeconfig);
    let printed = '';
    const output = new Writable({
      write(chunk: Buffer, _encoding, done) {
        printed += chunk.toString();
        done();
      },
    });
    const ok = await new Promise<boolean>((resolve, reject) => {
      new Exec(kube)
        .exec(
          config.namespace,
          pod,
          container,
          command,
          output,
          output,
          input ? Readable.from([input]) : null,
          false,
          ({ status }) => resolve(status === 'Success'),
        )
        .catch(reject);
    });
    return { ok, printed: printed.trim() };
  };
  /** As Postgres's administrator. */
  const psql = async (statement: string, database = 'postgres') => {
    const [pod] = await cluster().pods(
      `cnpg.io/cluster=${config.postgres},cnpg.io/instanceRole=primary`,
    );
    const { ok, printed } = await inPod(pod.metadata!.name!, 'postgres', [
      'psql',
      '-At',
      '-d',
      database,
      '-c',
      statement,
    ]);
    if (!ok) throw new Error(printed);
    return printed;
  };
  const python = async (id: string, script: string, guarded = true) => {
    const [pod] = await pods(id, 'odoo');
    return inPod(pod.metadata!.name!, 'odoo', [
      '/release/venv/bin/python',
      // -I takes no PYTHONPATH: without what keeps mail in.
      ...(guarded ? [] : ['-I']),
      '-c',
      script,
    ]);
  };
  const connect = (host: string, port: number) =>
    `import socket; socket.create_connection((${JSON.stringify(host)}, ${port}), 4).close(); print("connected")`;
  /** Sends a mail as Odoo does, through a mail server its own database names. */
  const sendMail = async (id: string, host: string, port: number) => {
    const [pod] = await pods(id, 'odoo');
    return inPod(
      pod.metadata!.name!,
      'odoo',
      [
        '/bin/sh',
        '-c',
        `head -n 6 | /release/venv/bin/python /release/odoo/odoo-bin shell -c /tmp/odoo.conf --no-http --log-level=error`,
      ],
      [
        `env['ir.mail_server'].create({'name': 'Real', 'smtp_host': '${host}', 'smtp_port': ${port}, 'smtp_encryption': 'none'})`,
        "server = env['ir.mail_server']",
        "message = server.build_email('odoo@example.test', ['someone@example.test'], 'Hello', 'Real mail')",
        'server.send_email(message)',
        "print('SENT')",
        '',
        '',
      ].join('\n'),
    );
  };
  /** Odoo's JSON-RPC login as `admin`: the user id, or null. */
  const logIn = async (created: Created) => {
    const { id, hostname } = created.instance;
    const data = JSON.stringify({
      jsonrpc: '2.0',
      method: 'call',
      params: {
        db: `zill_${id}`,
        login: 'admin',
        password: created.adminPassword,
      },
    });
    const { request: send } = await import('node:http');
    const body = await new Promise<string>((resolve, reject) => {
      const req = send(
        {
          host: 'cluster',
          path: '/web/session/authenticate',
          method: 'POST',
          headers: { Host: hostname, 'Content-Type': 'application/json' },
        },
        (res) => {
          let text = '';
          res.on('data', (chunk: Buffer) => (text += chunk.toString()));
          res.on('end', () => resolve(text));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
    return (JSON.parse(body) as { result?: { uid?: number } }).result?.uid;
  };
  /** Everything in the cluster with the instance's label, pods included. */
  const left = async (id: string) => {
    const lists = await Promise.all(
      [...KINDS, ['v1', 'Pod'] as const].map(async ([apiVersion, kind]) =>
        (await cluster().list(apiVersion, kind, labelsOf(id))).map(
          ({ metadata }) => `${kind} ${metadata?.name}`,
        ),
      ),
    );
    return lists.flat();
  };
  /** The instance's Jobs, and the Secrets and ConfigMaps they read. */
  const temporary = async (id: string) => {
    const lists = await Promise.all(
      ['batch/v1 Job', 'v1 Secret', 'v1 ConfigMap', 'v1 Pod'].map((of) => {
        const [apiVersion, kind] = of.split(' ');
        return cluster().list(apiVersion, kind, partOf(id, 'job'));
      }),
    );
    return lists.flat().map(({ metadata }) => metadata?.name);
  };
  const deployKeys = async () => {
    const rows: { deploy_private_key: string }[] = await db.query(
      'SELECT deploy_private_key FROM repositories',
    );
    for (const row of rows)
      for (const line of workers
        .get(SecretBox)
        .decrypt(row.deploy_private_key)
        .split('\n'))
        // The first line is the same in every key.
        if (line.length > 30 && !line.startsWith('b3BlbnNzaC1rZXktdjE'))
          secrets.add(line);
  };
  const databasePassword = async (id: string) => {
    const secret = await cluster().get<
      KubernetesObject & { data?: Record<string, string> }
    >(refs(id).password);
    secrets.add(Buffer.from(secret!.data!.password, 'base64').toString('utf8'));
  };

  beforeAll(async () => {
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
    // T-132 tests adding it.
    [{ id: serverId }] = await db.query(
      `INSERT INTO servers (team_id, name, kind, status) VALUES ($1, 'K8s', 'cluster', 'ready') RETURNING id`,
      [teamId],
    );
    expect(fixture('publish')).toBe(FIRST_COMMIT);
    for (const port of MAIL_PORTS) {
      const server = createServer((socket) => {
        connections.push(port);
        socket.on('error', () => undefined).write('220 test\r\n');
        socket.on('data', (data: Buffer) =>
          socket.write(
            /^DATA/i.test(data.toString()) ? '354 go\r\n' : '250 ok\r\n',
          ),
        );
      });
      await new Promise<void>((resolve) =>
        server.listen(port, '0.0.0.0', resolve),
      );
      mail.push(server);
    }
    watcher = (async () => {
      while (watching) {
        for (const [apiVersion, kind] of [...KINDS, ['v1', 'Pod'] as const])
          if (kind !== 'Secret')
            for (const object of await cluster()
              .list(apiVersion, kind, 'zillsh/instance')
              .catch(() => []))
              seen.add(JSON.stringify(object));
        await new Promise((r) => setTimeout(r, 1000));
      }
    })();
  }, 2 * MINUTE);

  afterAll(async () => {
    console.log('In the cluster:', times);
    watching = false;
    await watcher;
    for (const server of mail) server.close();
    await workers?.close();
    await ctx?.app.close();
  });

  it(
    'lives from its creation to its removal, beside another one',
    async () => {
      // --- Create, two at once ------------------------------------------------
      await queue.pause();
      const shop = (await post(
        '/instances',
        { name: 'shop', odooVersion: '17.0', serverId, volumeGb: 5 },
        201,
      )) as Created;
      const side = (await post(
        '/instances',
        { name: 'side', odooVersion: '17.0', serverId, production: true },
        201,
      )) as Created;
      const { id, hostname } = shop.instance;
      const other = side.instance.id;
      secrets.add(shop.adminPassword).add(side.adminPassword);
      const repository = (await post(
        `/instances/${id}/repositories`,
        {
          url: 'git@testserver:/srv/git/sample_addons.git',
          branch: 'main',
        },
        201,
      )) as { id: string; deployKey: string };
      fixture('authorize', repository.deployKey);
      await deployKeys();
      await queue.resume();
      const [created] = await Promise.all([
        ended('create', shop.update.runId),
        ended('create, beside it', side.update.runId),
      ]);
      await Promise.all([databasePassword(id), databasePassword(other)]);
      const [{ beside }] = await db.query(
        `SELECT a.started_at < b.finished_at AND b.started_at < a.finished_at AS beside
         FROM runs a, runs b WHERE a.id = $1 AND b.id = $2`,
        [shop.update.runId, side.update.runId],
      );
      expect(beside).toBe(true);
      expect(created.log).toMatch(/^TASK \[Fetch each repository\] \*\*\*$/m);
      expect(created.log).not.toContain('ZILLSH-RESULT');
      expect(created.result).toMatchObject({
        database: 'created',
        url: `http://${hostname}`,
        domains: [{ name: hostname, certificate: 'none', error: null }],
        repositories: [{ id: repository.id, commit: FIRST_COMMIT }],
      });
      const first = (await instanceRow(id))!;
      expect(first.status).toBe('running');
      expect(first.managed_conf).toContain('admin_passwd = ********');

      // Its main domain answers through the Ingress, and admin logs in.
      const login = await answers(hostname, 200);
      expect(login.body).toContain('name="login"');
      expect(await logIn(shop)).toBe(2);
      expect((await page(hostname, '/.well-known/zillsh-check')).body).toBe(id);
      // The repository's extra package, and its volume's size.
      expect(
        (await python(id, 'import tabulate; print(tabulate.__version__)'))
          .printed,
      ).toBe('0.9.0');
      expect(
        (await cluster().get(refs(id).volume))?.spec?.resources,
      ).toMatchObject({ requests: { storage: '5Gi' } });
      // Only what runs is left: no Job, and no Secret with a deploy key.
      expect(await temporary(id)).toEqual([]);
      const [odooPod] = await pods(id, 'odoo');
      expect(odooPod.spec).toMatchObject({
        automountServiceAccountToken: false,
        tolerations: expect.arrayContaining([
          expect.objectContaining({
            key: 'node.kubernetes.io/unreachable',
            tolerationSeconds: 30,
          }),
        ]),
      });
      expect(await pods(id, 'nginx')).toHaveLength(2);

      // --- Apart from the other one -------------------------------------------
      const address = odooPod.status!.podIP!;
      const [sideOdoo] = await pods(other, 'odoo');
      const [nginx] = await pods(id, 'nginx');
      const open = `timeout 4 bash -c '</dev/tcp/${address}/8069' && echo connected`;
      expect(
        (await inPod(nginx.metadata!.name!, 'nginx', ['bash', '-c', open]))
          .printed,
      ).toBe('connected');
      expect(
        (await inPod(sideOdoo.metadata!.name!, 'odoo', ['bash', '-c', open]))
          .ok,
      ).toBe(false);
      const select = (database: string) => [
        'psql',
        '-At',
        '-h',
        'postgres-rw',
        '-U',
        `zill_${other}`,
        '-d',
        database,
        '-c',
        'SELECT 1',
      ];
      const inSide = (command: string[]) =>
        inPod(sideOdoo.metadata!.name!, 'odoo', command);
      expect((await inSide(select(`zill_${other}`))).printed).toBe('1');
      expect((await inSide(select(`zill_${id}`))).printed).toContain(
        `permission denied for database "zill_${id}"`,
      );
      expect((await inSide(['ls', '/var/run/secrets/kubernetes.io'])).ok).toBe(
        false,
      );

      // --- No mail off production ---------------------------------------------
      const here = Object.values(networkInterfaces())
        .flat()
        .find((a) => a && a.family === 'IPv4' && !a.internal)!.address;
      // The test's own mail server can be reached from a pod: 2526 is no mail port.
      expect((await python(id, connect(here, 2526), false)).printed).toBe(
        'connected',
      );
      for (const port of [25, 465, 587, 2525])
        expect((await python(id, connect(here, port), false)).ok).toBe(false);
      connections.length = 0;
      const refused = await sendMail(id, here, 2526);
      expect(refused.printed).toContain('not marked Production');
      expect(refused.printed).not.toMatch(/^SENT$/m);
      expect(connections).toEqual([]);
      // The same, in production, reaches it.
      expect((await python(other, connect(here, 25), false)).printed).toBe(
        'connected',
      );
      await sendMail(other, here, 25);
      expect(connections.length).toBeGreaterThanOrEqual(2);

      // --- An update to a new commit, with a module upgrade ---------------------
      await psql(
        "INSERT INTO ir_config_parameter (key, value) VALUES ('zill.survivor', 'yes')",
        `zill_${id}`,
      );
      const second = fixture('commit', 'Second commit');
      const update = (await post(`/instances/${id}/updates`, {
        upgrade: ['base', 'zill_sample'],
      })) as { update: { id: string; runId: string } };
      const updated = await ended('update', update.update.runId);
      expect(updated.result).toMatchObject({
        database: 'kept',
        repositories: [{ commit: second }],
        skipped_upgrades: ['zill_sample'],
      });
      const next = (await instanceRow(id))!;
      expect(next.cluster.release).not.toBe(first.cluster.release);
      expect(next.cluster.odooCommit).toBe(first.cluster.odooCommit);
      expect(
        await psql(
          "SELECT value FROM ir_config_parameter WHERE key = 'zill.survivor'",
          `zill_${id}`,
        ),
      ).toBe('yes');
      await answers(hostname, 200);
      const [current] = await pods(id, 'odoo');

      // --- A build that fails leaves Odoo running -------------------------------
      const locked = (await post(
        `/instances/${id}/repositories`,
        { url: 'git@testserver:/srv/git/sample_addons.git', branch: 'other' },
        201,
      )) as { id: string };
      await deployKeys();
      const failing = (await post(`/instances/${id}/updates`)) as {
        update: { runId: string };
      };
      const failed = await ended(
        'an update whose build fails',
        failing.update.runId,
        'failed',
      );
      expect(failed.log).toContain('Could not read repository');
      expect(names(await pods(id, 'odoo'))).toEqual(names([current]));
      expect(await instanceRow(id)).toMatchObject({
        status: 'running',
        cluster: { release: next.cluster.release },
      });
      expect(await temporary(id)).toEqual([]);
      await request(ctx.http)
        .delete(team(`/instances/${id}/repositories/${locked.id}`))
        .set('Cookie', owner)
        .expect((res) => expect(res.status).toBeLessThan(300));
      // Detaching queued an update of its own, perhaps: let it end.
      for (const { id: run } of await db.query(
        "SELECT id FROM runs WHERE status IN ('queued', 'running')",
      ))
        await settled(run as string);

      // --- Settings: a good one, and one that is undone --------------------------
      const save = async (kind: string, text: string) => {
        const { versionId } = (
          await request(ctx.http)
            .get(team(`/instances/${id}/settings/${kind}`))
            .set('Cookie', owner)
            .expect(200)
        ).body as { versionId: string | null };
        return (
          await request(ctx.http)
            .put(team(`/instances/${id}/settings/${kind}`))
            .set('Cookie', owner)
            .send({ text, basedOn: versionId })
            .expect(202)
        ).body as { version: { id: string }; runId: string };
      };
      // Prefork: websockets then go to Odoo's second port.
      const secret = 'an-own-secret-value';
      secrets.add(secret);
      const good = await save(
        'odoo-conf',
        `workers = 2\nsome_api_key = ${secret}\n`,
      );
      await ended('settings', good.runId);
      const [preforked] = await pods(id, 'odoo');
      expect(preforked.metadata!.name).not.toBe(current.metadata!.name);
      expect(
        (await page(hostname, '/websocket/health')).status,
        'the websocket server',
      ).toBeLessThan(500);
      await answers(hostname, 200);

      const [{ id: runId }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'instance_configure', 'queued') RETURNING id`,
        [serverId],
      );
      const [{ id: versionId }] = await db.query(
        `INSERT INTO settings_versions (instance_id, kind, text, status, run_id)
         VALUES ($1, 'odoo_conf', $2, 'pending', $3) RETURNING id`,
        [id, workers.get(SecretBox).encrypt('workers = abc\n'), runId],
      );
      await queue.add(
        INSTANCE_CONFIGURE,
        { versionId, runId },
        { jobId: runId },
      );
      const undone = await ended(
        'settings that are undone',
        runId as string,
        'failed',
      );
      expect(undone.log).toContain('The previous settings were restored');
      // The pod with the previous settings never stopped.
      expect(names(await pods(id, 'odoo'))).toEqual(names([preforked]));
      await vi.waitFor(async () => {
        const [version] = await db.query(
          'SELECT status, error FROM settings_versions WHERE id = $1',
          [versionId],
        );
        expect(version.status).toBe('failed');
        expect(version.error).toMatch(/^With the new settings: Odoo/);
        expect(version.error).toContain('abc');
      });

      const packages = await save('requirements', 'phonenumbers==8.13.40\n');
      await ended('Python requirements', packages.runId);
      expect(
        (
          await python(
            id,
            'import phonenumbers, tabulate; print(phonenumbers.__version__)',
          )
        ).printed,
      ).toBe('8.13.40');
      expect((await instanceRow(id))!.cluster.odooCommit).toBe(
        first.cluster.odooCommit,
      );

      // --- Restart, stop, start --------------------------------------------------
      const statuses: number[] = [];
      let asking = true;
      const asker = (async () => {
        while (asking) {
          statuses.push(
            await page(hostname, '/web/health').then(
              ({ status }) => status,
              () => 0,
            ),
          );
          await new Promise((r) => setTimeout(r, 200));
        }
      })();
      const [before] = await pods(id, 'odoo');
      await ended(
        'restart',
        ((await post(`/instances/${id}/restart`)) as { runId: string }).runId,
      );
      asking = false;
      await asker;
      expect(names(await pods(id, 'odoo'))).not.toEqual(names([before]));
      times['answers during the restart that were no 200'] =
        `${statuses.filter((status) => status !== 200).length} of ${statuses.length}`;
      expect(statuses.filter((status) => status !== 200)).toEqual([]);

      await ended(
        'stop',
        ((await post(`/instances/${id}/stop`)) as { runId: string }).runId,
      );
      expect(await pods(id, 'odoo')).toEqual([]);
      const stopped = await answers(hostname, 503);
      expect(stopped.body).toMatch(/stopped/i);
      expect((await page(hostname, '/.well-known/zillsh-check')).status).toBe(
        200,
      );
      expect((await instanceRow(id))!.status).toBe('stopped');
      await ended(
        'start',
        ((await post(`/instances/${id}/start`)) as { runId: string }).runId,
      );
      await vi.waitFor(
        async () => expect((await page(hostname)).status).toBe(200),
        { timeout: 30_000, interval: 500 },
      );
      expect((await instanceRow(id))!.status).toBe('running');

      // --- What an interrupted run left, at startup --------------------------------
      // (Killing the API itself is checked by hand: the task's Notes.)
      const [{ id: interrupted }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status, started_at) VALUES ($1, 'instance_deploy', 'running', now()) RETURNING id`,
        [serverId],
      );
      await db.query(
        `INSERT INTO updates (instance_id, run_id, trigger, upgrade, database, repositories)
         VALUES ($1, $2, 'manual', '"none"', 'keep', '[]')`,
        [id, interrupted],
      );
      const leftovers = new InstanceObjects(config, id, interrupted as string);
      const { job, reads } = leftovers.build(
        { fetch: {}, build: {} },
        { a1b2c3d4: 'not a key' },
        {},
        600,
      );
      for (const object of [...reads, job]) await cluster().create(object);
      await cluster().scale(refs(id).odoo.name, 0);
      expect((await temporary(id)).length).toBeGreaterThanOrEqual(3);
      await workers.get(StaleRuns).onApplicationBootstrap();
      expect((await settled(interrupted as string)).status).toBe('failed');
      await vi.waitFor(
        async () => {
          expect(await temporary(id)).toEqual([]);
          await answers(hostname, 200);
        },
        { timeout: 3 * MINUTE, interval: 1000 },
      );

      // The last two releases are kept, of the four that were built.
      const listed = await runJob(
        cluster(),
        {
          apiVersion: 'batch/v1',
          kind: 'Job',
          metadata: { name: 'zillsh-test-releases' },
          spec: {
            backoffLimit: 0,
            ttlSecondsAfterFinished: 60,
            template: {
              spec: {
                ...restrictedPod(
                  [
                    {
                      name: 'ls',
                      image: config.runtimeImage,
                      command: ['ls', '/volume/releases'],
                      volumeMounts: [{ name: 'volume', mountPath: '/volume' }],
                    },
                  ],
                  [
                    {
                      name: 'volume',
                      persistentVolumeClaim: {
                        claimName: refs(id).volume.name,
                      },
                    },
                  ],
                ),
                restartPolicy: 'Never',
              } as V1PodSpec,
            },
          },
        },
        { pollMs: 1000, timeoutMs: MINUTE },
      );
      expect(listed.output.split('\n')).toHaveLength(2);
      expect(listed.output).toContain(
        `${(await instanceRow(id))!.cluster.release}.tar.zst`,
      );

      // --- Remove --------------------------------------------------------------------
      const remove = async (instance: string, body: object) =>
        (
          await request(ctx.http)
            .delete(team(`/instances/${instance}`))
            .set('Cookie', owner)
            .send(body)
            .expect(202)
        ).body as { runId: string };
      await ended('remove', (await remove(id, {})).runId);
      await vi.waitFor(async () =>
        expect(await instanceRow(id)).toBeUndefined(),
      );
      expect(await left(id)).toEqual([]);
      expect(
        await psql(
          `SELECT datname FROM pg_database WHERE datname = 'zill_${id}' UNION ALL SELECT rolname FROM pg_roles WHERE rolname = 'zill_${id}'`,
        ),
      ).toBe('');
      // The other one never noticed.
      expect((await page(side.instance.hostname)).status).toBe(200);
      expect(
        (await cluster().get<V1Deployment>(refs(other).odoo))?.spec?.template
          .metadata?.labels?.[RUN],
      ).toBe(side.update.runId);
      await ended(
        'remove, the other one',
        (await remove(other, { confirmName: 'side' })).runId,
      );
      expect(await left(other)).toEqual([]);

      // --- No secret where it doesn't belong ------------------------------------------
      expect(secrets.size).toBeGreaterThan(6);
      const jobs = await queue.getJobs();
      const places = {
        'the cluster, but for its Secrets': [...seen].join('\n'),
        'the runs': JSON.stringify(await db.query('SELECT * FROM runs')),
        'the jobs': JSON.stringify(jobs.map((job) => job.toJSON())),
        'the activity': JSON.stringify(
          await db.query('SELECT * FROM activities'),
        ),
        'the notifications': JSON.stringify(
          await db.query('SELECT * FROM notifications'),
        ),
        'the versions': JSON.stringify(
          await db.query('SELECT * FROM settings_versions'),
        ),
      };
      expect(seen.size).toBeGreaterThan(50);
      for (const [place, text] of Object.entries(places))
        for (const value of secrets)
          for (const form of [value, Buffer.from(value).toString('base64')])
            expect(text.includes(form), `a secret in ${place}`).toBe(false);
    },
    45 * MINUTE,
  );
});
