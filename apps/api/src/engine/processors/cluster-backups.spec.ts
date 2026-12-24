import {
  CopyObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Exec, KubeConfig, type V1Secret } from '@kubernetes/client-node';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { existsSync } from 'node:fs';
import { get } from 'node:http';
import { Readable, Writable } from 'node:stream';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import {
  createTestApp,
  resetDatabase,
  sessionCookie,
} from '../../../test/app.js';
import { SETUP_TOKEN } from '../../../test/test-env.js';
import { testServer as target } from '../../../test/testserver.js';
import { type ClusterConfig, loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ClusterClient } from '../cluster/cluster-client.js';
import { ClusterInstances, TIMING } from '../cluster/cluster-instances.js';
import {
  INSTANCE,
  KINDS,
  labelsOf,
  partOf,
  refs,
} from '../cluster/instance-objects.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SERVER_BOOTSTRAP } from '../jobs.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { BackupSchedule } from './backup-jobs.js';
import { EngineWorkersModule } from './engine-workers.module.js';
import { runError } from './run-error.js';

// Backups, restores and copies in the cluster, with the chart's own rights,
// and backups that go between it and a server (T-137):
//   docker compose -f compose.dev.yml up -d --wait cluster testserver s3
// The test server on Ubuntu 24.04 has Postgres 16, older than the cluster's.
// Skipped without the cluster. About 25 minutes.
const MINUTE = 60_000;
const env = process.env as Record<string, string>;
const password = 'a long enough password';
const MANAGED_BY = 'app.kubernetes.io/managed-by=zillsh';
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

const storage = {
  endpoint: env.ZILL_DEV_S3_ENDPOINT,
  region: env.ZILL_DEV_S3_REGION,
  bucket: env.ZILL_DEV_S3_BUCKET,
  accessKey: env.ZILL_DEV_S3_ACCESS_KEY,
  secretKey: env.ZILL_DEV_S3_SECRET_KEY,
};
const Bucket = storage.bucket;
const s3 = new S3Client({
  endpoint: storage.endpoint,
  region: storage.region,
  forcePathStyle: true,
  credentials: {
    accessKeyId: storage.accessKey,
    secretAccessKey: storage.secretKey,
  },
});
const stored = async (Prefix: string) =>
  (
    (await s3.send(new ListObjectsV2Command({ Bucket, Prefix }))).Contents ?? []
  ).map((o) => o.Key!.slice(Prefix.length));
const read = async (Key: string) =>
  Buffer.from(
    await (
      await s3.send(new GetObjectCommand({ Bucket, Key }))
    ).Body!.transformToByteArray(),
  );

interface RunRow {
  status: string;
  log: string;
  result: Record<string, unknown> | null;
  started_at: Date;
  finished_at: Date;
}
interface Created {
  instance: { id: string; hostname: string };
  update: { id: string; runId: string };
}
interface BackupRow {
  id: string;
  key: string;
  status: string;
  filestore: boolean;
  database_bytes: string | null;
  filestore_bytes: string | null;
}

const page = (hostname: string) =>
  new Promise<number>((resolve, reject) =>
    get(
      {
        host: 'cluster',
        path: '/web/login',
        headers: { Host: hostname },
        timeout: 10_000,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    )
      .on('timeout', function (this: { destroy(e: Error): void }) {
        this.destroy(new Error('timeout'));
      })
      .on('error', reject),
  );

describe.runIf(reachable)('backups in the cluster', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;
  let clusterId: string;
  let serverId: string;
  const prefix = `t137-${Date.now()}`;
  const secrets = new Set<string>([storage.secretKey]);
  /** Every object seen in the cluster but the Secrets, and by name the Secrets that held a storage's credentials. */
  const seen = new Set<string>();
  const holding = new Set<string>();
  let watching = true;
  let watcher: Promise<void>;
  const times: Record<string, string> = {};

  /** The two instances: `shop`, in production, and `dev`, from a server's backup. */
  let shop: Created['instance'];
  let dev: Created['instance'];
  let full: BackupRow;
  let databaseOnly: BackupRow;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const post = async (path: string, body: object = {}, status = 202) =>
    (
      await request(ctx.http)
        .post(team(path))
        .set('Cookie', owner)
        .send(body)
        .expect(status)
    ).body;
  const settled = async (runId: string, minutes = 15): Promise<RunRow> => {
    const deadline = performance.now() + minutes * MINUTE;
    let row: RunRow;
    do {
      await new Promise((r) => setTimeout(r, 500));
      [row] = await db.query(
        'SELECT status, log, result, started_at, finished_at FROM runs WHERE id = $1',
        [runId],
      );
    } while (
      ['queued', 'running'].includes(row.status) &&
      performance.now() < deadline
    );
    return row;
  };
  const ended = async (what: string, runId: string, status = 'success') => {
    const row = await settled(runId);
    expect(row.status, `${what}\n${row.log.slice(-4000)}`).toBe(status);
    times[what] =
      `${Math.round((+row.finished_at - +row.started_at) / 1000)} s`;
    return row;
  };
  const row = async (id: string) =>
    (
      await db.query(
        'SELECT status, database_name, managed_conf, cluster FROM instances WHERE id = $1',
        [id],
      )
    )[0] as
      | { status: string; database_name: string | null; managed_conf: string }
      | undefined;
  /** The run ends before what it leads to is recorded. */
  const becomes = (id: string, status: string) =>
    vi.waitFor(async () => expect((await row(id))?.status).toBe(status), {
      timeout: 10_000,
    });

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
    if (!ok) throw new Error(`${command.join(' ')}\n${printed}`);
    return printed.trim();
  };
  /** As Postgres's administrator. */
  const psql = async (statement: string, database = 'postgres') => {
    const [pod] = await cluster().pods(
      `cnpg.io/cluster=${config.postgres},cnpg.io/instanceRole=primary`,
    );
    return inPod(pod.metadata!.name!, 'postgres', [
      'psql',
      '-At',
      '-v',
      'ON_ERROR_STOP=1',
      '-d',
      database,
      '-c',
      statement,
    ]);
  };
  const odooPod = async (id: string) =>
    (await cluster().pods(partOf(id, 'odoo'))).find(
      ({ metadata }) => !metadata?.deletionTimestamp,
    )?.metadata?.name;
  const inOdoo = async (id: string, command: string[], input = '') =>
    inPod((await odooPod(id))!, 'odoo', command, input);
  const databaseOf = async (id: string) =>
    (await row(id))!.database_name ?? `zill_${id}`;
  const sql = async (id: string, statement: string) =>
    psql(statement, await databaseOf(id));
  /** A company's name and one attachment with a file, both `mark`. */
  const change = async (id: string, mark: string) => {
    await sql(id, `UPDATE res_company SET name = '${mark}' WHERE id = 1`);
    const printed = await inOdoo(
      id,
      [
        '/bin/sh',
        '-c',
        'head -n 4 | /release/venv/bin/python /release/odoo/odoo-bin shell -c /tmp/odoo.conf --no-http --log-level=error',
      ],
      [
        `a = env['ir.attachment'].create({'name': 'zillsh ${mark}', 'raw': b'the file of ${mark} ' * 100})`,
        'env.cr.commit()',
        "print('MADE', a.store_fname)",
        '',
        '',
      ].join('\n'),
    );
    expect(printed).toMatch(/MADE \w\w\/\w+/);
  };
  /** What `change` left: the company's name, and each attachment whose file can be read. */
  const holds = async (id: string) => {
    const database = await databaseOf(id);
    const files = (
      await sql(
        id,
        `SELECT name || '|' || store_fname FROM ir_attachment WHERE name LIKE 'zillsh %' ORDER BY id`,
      )
    )
      .split('\n')
      .filter(Boolean);
    const readable: string[] = [];
    for (const file of files) {
      const [name, path] = file.split('|');
      const mark = name.replace('zillsh ', '');
      const text = await inOdoo(id, [
        'cat',
        `/data/filestore/${database}/${path}`,
      ]);
      expect(text).toBe(`the file of ${mark} `.repeat(100).trim());
      readable.push(mark);
    }
    return {
      company: await sql(id, 'SELECT name FROM res_company WHERE id = 1'),
      files: readable,
    };
  };
  const neutralized = async (id: string) =>
    (await sql(
      id,
      `SELECT value FROM ir_config_parameter WHERE key = 'database.is_neutralized'`,
    )) || 'no';
  const uuid = (id: string) =>
    sql(
      id,
      `SELECT value FROM ir_config_parameter WHERE key = 'database.uuid'`,
    );
  const databases = async (id: string) =>
    (
      await psql(
        `SELECT datname FROM pg_database WHERE datname LIKE 'zill\\_${id}%' ORDER BY 1`,
      )
    )
      .split('\n')
      .filter(Boolean);
  /** One database, one filestore, one odoo.conf, and nothing of a run. */
  const nothingElse = async (id: string) => {
    const database = await databaseOf(id);
    expect(await databases(id)).toEqual([database]);
    expect(
      await psql(
        `SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '${database}'`,
      ),
    ).toBe(`zill_${id}`);
    expect(await inOdoo(id, ['ls', '/data/filestore'])).toBe(database);
    expect(await temporary(id)).toEqual([]);
    expect(
      await cluster().list('v1', 'Secret', partOf(id, 'odoo')),
    ).toHaveLength(1);
  };
  const listed = async (
    labels: string,
    kinds: readonly (readonly [string, string])[],
  ) =>
    (
      await Promise.all(
        kinds.map(async ([apiVersion, kind]) =>
          (await cluster().list(apiVersion, kind, labels)).map(
            ({ metadata }) => `${kind} ${metadata?.name}`,
          ),
        ),
      )
    ).flat();
  const temporary = (id: string) =>
    listed(partOf(id, 'job'), [
      ['batch/v1', 'Job'],
      ['v1', 'Secret'],
      ['v1', 'ConfigMap'],
      ['v1', 'Pod'],
    ]);
  const answers = (hostname: string) =>
    vi.waitFor(async () => expect(await page(hostname)).toBe(200), {
      timeout: 30_000,
      interval: 500,
    });

  const backupRow = async (id: string): Promise<BackupRow> =>
    (await db.query('SELECT * FROM backups WHERE id = $1', [id]))[0];
  const backUp = async (what: string, id: string, body: object = {}) => {
    const made = (await post(`/instances/${id}/backups`, body)) as {
      id: string;
      runId: string;
    };
    await ended(what, made.runId);
    await vi.waitFor(async () =>
      expect((await backupRow(made.id)).status).toBe('success'),
    );
    return backupRow(made.id);
  };
  const restoring = async (
    into: Created['instance'],
    backup: Pick<BackupRow, 'id'>,
  ) =>
    (
      (await post(`/backups/${backup.id}/restore`, {
        instanceId: into.id,
        confirm: into.hostname,
      })) as { runId: string }
    ).runId;
  const create = async (body: object) =>
    (await post(
      '/instances',
      { odooVersion: '17.0', ...body },
      201,
    )) as Created;
  const useStorage = (id: string, backupStorageId: string | null) =>
    request(ctx.http)
      .patch(team(`/instances/${id}`))
      .set('Cookie', owner)
      .send({ backupStorageId })
      .expect(200);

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
    [{ id: clusterId }] = await db.query(
      `INSERT INTO servers (team_id, name, kind, status) VALUES ($1, 'K8s', 'cluster', 'ready') RETURNING id`,
      [teamId],
    );
    serverId = (
      await post(
        '/servers',
        { name: 'Box', host: 'testserver', user: 'ubuntu' },
        201,
      )
    ).id;
    await db.query(
      `UPDATE servers SET private_key = $2, host_key = $3, status = 'ready' WHERE id = $1`,
      [
        serverId,
        workers.get(SecretBox).encrypt(target.privateKey),
        target.hostKey,
      ],
    );
    await post(
      '/backup-storages',
      { name: 'Backups', kind: 's3', s3: { ...storage, prefix } },
      201,
    );
    watcher = (async () => {
      while (watching) {
        for (const [apiVersion, kind] of [...KINDS, ['v1', 'Pod'] as const])
          for (const object of await cluster()
            .list(apiVersion, kind, MANAGED_BY)
            .catch(() => [])) {
            if (kind !== 'Secret') seen.add(JSON.stringify(object));
            else if ((object as V1Secret).data?.['storage.json'])
              holding.add(object.metadata!.name!);
          }
        await new Promise((r) => setTimeout(r, 1000));
      }
    })();
  }, 2 * MINUTE);

  afterAll(async () => {
    console.log('In the cluster:', times);
    watching = false;
    await watcher;
    await workers?.close();
    await ctx?.app.close();
  });

  it(
    'starts from a server’s backup, neutralized off production, beside one created new',
    async () => {
      const [{ id: boot }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'queued') RETURNING id`,
        [serverId],
      );
      await queue.add(
        SERVER_BOOTSTRAP,
        { serverId, runId: boot },
        { jobId: boot as string },
      );
      // A crashed run may have left instances there: their ports would answer for ours.
      await new SshExec().run(
        target,
        ['sh', '-c', "sudo -n systemctl stop 'zill-odoo@*' 2>/dev/null; true"],
        { timeoutMs: 60_000 },
      );
      const inCluster = await create({
        name: 'shop',
        serverId: clusterId,
        production: true,
        volumeGb: 5,
      });
      shop = inCluster.instance;
      const onServer = await create({
        name: 'old',
        serverId,
        production: true,
      });
      await Promise.all([
        ended('create', inCluster.update.runId),
        ended('create, on the server', onServer.update.runId),
      ]);
      const backup = await backUp(
        'back up, on the server',
        onServer.instance.id,
      );
      const from = await create({
        name: 'dev',
        serverId: clusterId,
        backupId: backup.id,
      });
      dev = from.instance;
      const made = await ended(
        'create from a server’s backup',
        from.update.runId,
      );
      expect(made.result).toMatchObject({ database: 'restored' });
      await becomes(dev.id, 'running');
      await answers(dev.hostname);
      expect(await databaseOf(dev.id)).toBe(
        `zill_${dev.id}_${from.update.runId.slice(0, 8)}`,
      );
      expect((await row(dev.id))!.managed_conf).toContain(
        `db_name = ${await databaseOf(dev.id)}\n`,
      );
      expect(await neutralized(dev.id)).toBe('true');
      await nothingElse(dev.id);
    },
    35 * MINUTE,
  );

  it(
    'backs up with and without the filestore, by hand and by the schedule',
    async () => {
      await change(shop.id, 'before');
      full = await backUp('full backup', shop.id);
      const sizes = async (key: string) =>
        Object.fromEntries(
          (
            (
              await s3.send(
                new ListObjectsV2Command({ Bucket, Prefix: `${key}/` }),
              )
            ).Contents ?? []
          ).map((o) => [o.Key!.slice(key.length + 1), String(o.Size)]),
        );
      expect(await sizes(full.key)).toEqual({
        'database.dump': full.database_bytes,
        'filestore.tar.gz': full.filestore_bytes,
      });
      databaseOnly = await backUp('database-only backup', shop.id, {
        filestore: false,
      });
      expect(databaseOnly).toMatchObject({
        filestore: false,
        filestore_bytes: null,
      });
      expect(await sizes(databaseOnly.key)).toEqual({
        'database.dump': databaseOnly.database_bytes,
      });

      // The production instance is due; the other isn't one.
      await db.query(
        `UPDATE instances SET production = false WHERE name = 'old'`,
      );
      expect(await workers.get(BackupSchedule).queueDue()).toEqual([shop.id]);
      expect(await workers.get(BackupSchedule).queueDue()).toEqual([]);
      const [scheduled] = await db.query(
        `SELECT id, run_id FROM backups WHERE kind = 'scheduled'`,
      );
      await ended('scheduled backup', scheduled.run_id as string);
      expect(await temporary(shop.id)).toEqual([]);
    },
    10 * MINUTE,
  );

  it(
    'restores each, attachments too, and leaves nothing of the data before',
    async () => {
      const before = await databaseOf(shop.id);
      await change(shop.id, 'after');
      expect(await holds(shop.id)).toEqual({
        company: 'after',
        files: ['before', 'after'],
      });
      const runId = await restoring(shop, full);
      await ended('restore, full', runId);
      await becomes(shop.id, 'running');
      await answers(shop.hostname);
      expect(await holds(shop.id)).toEqual({
        company: 'before',
        files: ['before'],
      });
      const database = await databaseOf(shop.id);
      expect(database).toBe(`zill_${shop.id}_${runId.slice(0, 8)}`);
      expect(database).not.toBe(before);
      await nothingElse(shop.id);
      // Production keeps its mail servers and its own identity.
      expect(await neutralized(shop.id)).toBe('no');

      await change(shop.id, 'later');
      await ended(
        'restore, database only',
        await restoring(shop, databaseOnly),
      );
      await becomes(shop.id, 'running');
      await answers(shop.hostname);
      expect(await holds(shop.id)).toEqual({
        company: 'before',
        files: ['before'],
      });
      await nothingElse(shop.id);
    },
    15 * MINUTE,
  );

  it(
    'changes nothing for a broken backup, and goes back when Odoo doesn’t start on one',
    async () => {
      const pod = await odooPod(shop.id);
      const database = await databaseOf(shop.id);
      const held = await holds(shop.id);
      // Its filestore was cut short in the storage: the database is whole.
      const broken = `${full.key}-broken`;
      await s3.send(
        new CopyObjectCommand({
          Bucket,
          CopySource: `${Bucket}/${full.key}/database.dump`,
          Key: `${broken}/database.dump`,
        }),
      );
      const archive = await read(`${full.key}/filestore.tar.gz`);
      await s3.send(
        new PutObjectCommand({
          Bucket,
          Key: `${broken}/filestore.tar.gz`,
          Body: archive.subarray(0, archive.length / 2),
        }),
      );
      const [{ id: brokenId }] = await db.query(
        `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname, storage_id, kind, key, filestore, odoo_version, status)
         SELECT team_id, instance_id, source_instance_id, source_name, source_hostname, storage_id, 'manual', $2, true, odoo_version, 'success'
         FROM backups WHERE id = $1 RETURNING id`,
        [full.id, broken],
      );
      const failed = await ended(
        'restore, of a broken backup',
        await restoring(shop, { id: brokenId as string }),
        'failed',
      );
      expect(runError(failed.log)).toMatch(/filestore\.tar\.gz/);
      await becomes(shop.id, 'running');
      expect(await odooPod(shop.id)).toBe(pod);
      expect(await databaseOf(shop.id)).toBe(database);
      expect(await holds(shop.id)).toEqual(held);
      await nothingElse(shop.id);

      // A whole backup of a database that Odoo can't start on.
      await sql(shop.id, 'ALTER TABLE ir_ui_view RENAME TO ir_ui_view_away');
      const sick = await backUp('backup of a sick database', shop.id).finally(
        () => sql(shop.id, 'ALTER TABLE ir_ui_view_away RENAME TO ir_ui_view'),
      );
      const engine = workers.get(ClusterInstances);
      engine.timing = { ...TIMING, odooMs: MINUTE };
      const back = await ended(
        'restore, that goes back',
        await restoring(shop, sick),
        'failed',
      ).finally(() => (engine.timing = TIMING));
      expect(runError(back.log).split('\n')[0]).toBe(
        'With the new data: Odoo did not answer within 1 minutes. The previous data were put back and Odoo answers again. Its last log lines with the new data:',
      );
      await becomes(shop.id, 'running');
      await answers(shop.hostname);
      expect(await databaseOf(shop.id)).toBe(database);
      expect((await row(shop.id))!.managed_conf).toContain(
        `db_name = ${database}\n`,
      );
      expect(await holds(shop.id)).toEqual(held);
      await nothingElse(shop.id);
    },
    15 * MINUTE,
  );

  it(
    'copies a neutralized instance, one after the other with the source’s own runs',
    async () => {
      const first = (await post(`/instances/${shop.id}/backups`)) as {
        runId: string;
      };
      await vi.waitFor(
        async () =>
          expect(
            (
              await db.query('SELECT status FROM runs WHERE id = $1', [
                first.runId,
              ])
            )[0].status,
          ).toBe('running'),
        { timeout: 30_000, interval: 200 },
      );
      const { update } = (await post(`/instances/${dev.id}/copy`, {
        fromInstanceId: shop.id,
      })) as { update: { runId: string } };
      await vi.waitFor(
        async () =>
          expect(
            (
              await db.query('SELECT status FROM runs WHERE id = $1', [
                update.runId,
              ])
            )[0].status,
          ).toBe('running'),
        { timeout: 5 * MINUTE, interval: 200 },
      );
      const after = (await post(`/instances/${shop.id}/restart`)) as {
        runId: string;
      };
      const [one, two, three] = [
        await ended('backup before the copy', first.runId),
        await ended('copy', update.runId),
        await ended('restart after the copy', after.runId),
      ];
      expect(+two.started_at).toBeGreaterThanOrEqual(+one.finished_at);
      expect(+three.started_at).toBeGreaterThanOrEqual(+two.finished_at);
      expect(two.result).toMatchObject({ database: 'copied' });
      await becomes(dev.id, 'running');
      await answers(dev.hostname);
      expect(await holds(dev.id)).toEqual({
        company: 'before',
        files: ['before'],
      });
      expect(await neutralized(dev.id)).toBe('true');
      expect(await uuid(dev.id)).not.toBe(await uuid(shop.id));
      expect(await neutralized(shop.id)).toBe('no');
      await nothingElse(dev.id);
      await nothingElse(shop.id);
    },
    20 * MINUTE,
  );

  it(
    'restores into a stopped instance, which stays stopped with its previous data until it starts',
    async () => {
      const previous = await databaseOf(dev.id);
      await change(dev.id, 'dev');
      const stop = (await post(`/instances/${dev.id}/stop`)) as {
        runId: string;
      };
      await ended('stop', stop.runId);
      await becomes(dev.id, 'stopped');
      const runId = await restoring(dev, full);
      const run = await ended('restore, stopped', runId);
      expect(run.log).toContain(
        `ok: [cluster] => dev is stopped, so it stays stopped. Start it to run Odoo on the restored backup. Its previous data stay in the database ${previous} until Odoo has answered on the restored ones\n`,
      );
      await becomes(dev.id, 'stopped');
      expect(await odooPod(dev.id)).toBeUndefined();
      const database = `zill_${dev.id}_${runId.slice(0, 8)}`;
      expect(await databaseOf(dev.id)).toBe(database);
      expect(await databases(dev.id)).toEqual([previous, database].sort());
      const start = (await post(`/instances/${dev.id}/start`)) as {
        runId: string;
      };
      await ended('start, on the restored data', start.runId);
      await becomes(dev.id, 'running');
      await answers(dev.hostname);
      expect(await holds(dev.id)).toEqual({
        company: 'before',
        files: ['before'],
      });
      // Another production's backup, in an instance that isn't one.
      expect(await neutralized(dev.id)).toBe('true');
      await nothingElse(dev.id);
    },
    10 * MINUTE,
  );

  it(
    'uses a folder on a server over SFTP, and says what to open when it can’t',
    async () => {
      const added = (await post(
        '/backup-storages',
        {
          name: 'Folder',
          kind: 'server_folder',
          serverFolder: { serverId, folder: '/srv/zillsh-backups' },
        },
        201,
      )) as { id: string };
      await vi.waitFor(
        async () =>
          expect(
            (
              await db.query(
                'SELECT status FROM backup_storages WHERE id = $1',
                [added.id],
              )
            )[0].status,
          ).toBe('ready'),
        { timeout: 5 * MINUTE, interval: 1000 },
      );
      await useStorage(dev.id, added.id);
      const inFolder = await backUp('backup to a server’s folder', dev.id);
      expect(Number(inFolder.filestore_bytes)).toBeGreaterThan(0);
      await change(dev.id, 'changed');
      await ended(
        'restore from a server’s folder',
        await restoring(dev, inFolder),
      );
      expect((await holds(dev.id)).company).toBe('before');

      // A firewall in between: nothing listens there.
      await db.query('UPDATE servers SET port = 2222 WHERE id = $1', [
        serverId,
      ]);
      const hint =
        "Zillsh: K8s can't reach the backup folder on server Box, over SFTP at testserver port 2222. " +
        "In Box's firewall, allow the cluster's nodes to connect to that port, then try again.";
      try {
        const made = (await post(`/instances/${dev.id}/backups`)) as {
          id: string;
          runId: string;
        };
        const refused = await ended(
          'backup it can’t reach',
          made.runId,
          'failed',
        );
        expect(runError(refused.log)).toBe(hint);
        await vi.waitFor(async () =>
          expect(await backupRow(made.id)).toMatchObject({
            status: 'failed',
            database_bytes: null,
          }),
        );
        const database = await databaseOf(dev.id);
        const unread = await ended(
          'restore it can’t reach',
          await restoring(dev, inFolder),
          'failed',
        );
        expect(runError(unread.log)).toBe(hint);
        await becomes(dev.id, 'running');
        expect(await databaseOf(dev.id)).toBe(database);
      } finally {
        // The metrics, read each minute, may have found it unreachable meanwhile.
        await db.query(
          `UPDATE servers SET port = 22, status = 'ready' WHERE id = $1`,
          [serverId],
        );
      }
      await nothingElse(dev.id);
      await useStorage(dev.id, null);
    },
    15 * MINUTE,
  );

  it(
    'builds Odoo’s zip, and starts a new instance from its own backup, which an older Postgres refuses',
    async () => {
      const zip = (await post(`/backups/${full.id}/export`)) as {
        runId: string;
      };
      const [{ server_id: where }] = await db.query(
        'SELECT server_id FROM runs WHERE id = $1',
        [zip.runId],
      );
      expect(where).toBe(clusterId);
      const [again, onServer] = [
        await create({
          name: 'again',
          serverId: clusterId,
          backupId: full.id,
          production: true,
        }),
        await create({ name: 'older', serverId, backupId: full.id }),
      ];
      const built = await ended('zip', zip.runId);
      const bytes = await read(`${full.key}/odoo.zip`);
      expect(built.result).toEqual({ zip_bytes: bytes.length });
      const names = bytes.toString('latin1');
      for (const member of ['dump.sql', 'manifest.json', 'filestore/'])
        expect(names).toContain(member);
      expect(
        await listed(`!${INSTANCE},${MANAGED_BY}`, [
          ['batch/v1', 'Job'],
          ['v1', 'Secret'],
          ['v1', 'ConfigMap'],
        ]),
      ).toEqual([]);

      const refused = await ended(
        'its backup on a server with Postgres 16',
        onServer.update.runId,
        'failed',
      );
      expect(runError(refused.log)).toBe(
        'The backup comes from Postgres 18, and this server runs Postgres 16, which cannot restore it. Restore it onto a server with Postgres 18 or newer.',
      );
      await ended('create from its own backup', again.update.runId);
      await becomes(again.instance.id, 'running');
      await answers(again.instance.hostname);
      expect(await holds(again.instance.id)).toEqual({
        company: 'before',
        files: ['before'],
      });
      expect(await neutralized(again.instance.id)).toBe('no');
      await nothingElse(again.instance.id);
    },
    20 * MINUTE,
  );

  it(
    'leaves nothing but the final backup of a removed instance, and no credential anywhere',
    async () => {
      secrets.add(target.privateKey.split('\n')[2]);
      for (const { private_key: key } of await db.query(
        'SELECT private_key FROM backup_storages WHERE private_key IS NOT NULL',
      ))
        secrets.add(
          workers
            .get(SecretBox)
            .decrypt(key as string)
            .split('\n')[2],
        );
      for (const id of [shop.id, dev.id]) {
        const secret = await cluster().get<V1Secret>(refs(id).password);
        secrets.add(
          Buffer.from(secret!.data!.password, 'base64').toString('utf8'),
        );
      }
      const removal = (
        await request(ctx.http)
          .delete(team(`/instances/${shop.id}`))
          .set('Cookie', owner)
          .send({ finalBackup: true, confirmName: 'shop' })
          .expect(202)
      ).body as { runId: string; backupId: string };
      await ended('remove, with a final backup', removal.runId);
      await vi.waitFor(async () => expect(await row(shop.id)).toBeUndefined());
      const last = await backupRow(removal.backupId);
      expect(last.status).toBe('success');
      expect(await stored(`${last.key}/`)).toEqual([
        'database.dump',
        'filestore.tar.gz',
      ]);
      expect(
        await listed(labelsOf(shop.id), [...KINDS, ['v1', 'Pod']]),
      ).toEqual([]);
      expect(await databases(shop.id)).toEqual([]);
      expect(
        await psql(
          `SELECT rolname FROM pg_roles WHERE rolname = 'zill_${shop.id}'`,
        ),
      ).toBe('');

      expect(secrets.size).toBeGreaterThanOrEqual(5);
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
      };
      expect(seen.size).toBeGreaterThan(50);
      for (const [place, text] of Object.entries(places))
        for (const value of secrets)
          for (const form of [value, Buffer.from(value).toString('base64')])
            expect(text.includes(form), `a secret in ${place}`).toBe(false);
      // The credentials were in the Secrets of those steps alone.
      expect(holding.size).toBeGreaterThan(5);
      for (const name of holding)
        expect(name).toMatch(
          /^zill-([a-z0-9]{8}-)?(backup|restore|export)-[0-9a-f]{8}$/,
        );
    },
    10 * MINUTE,
  );
});
