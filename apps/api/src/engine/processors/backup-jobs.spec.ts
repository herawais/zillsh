import {
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Job, Queue } from 'bullmq';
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
import { BackupStorage } from '../../modules/backups/entities.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { METRICS_PRUNE, SERVER_BOOTSTRAP } from '../jobs.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { BackupSchedule, InstanceBackup } from './backup-jobs.js';
import { EngineProcessor } from './engine.processor.js';
import { EngineWorkersModule } from './engine-workers.module.js';

// Backs up and restores T-018's fixture on the compose test server, into T-029's storage:
//   docker compose -f compose.dev.yml up -d --wait testserver s3
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const env = process.env as Record<string, string>;
const storage = {
  endpoint: env.ZILL_DEV_S3_ENDPOINT,
  region: env.ZILL_DEV_S3_REGION,
  bucket: env.ZILL_DEV_S3_BUCKET,
  accessKey: env.ZILL_DEV_S3_ACCESS_KEY,
  secretKey: env.ZILL_DEV_S3_SECRET_KEY,
};
const s3 = new S3Client({
  endpoint: storage.endpoint,
  region: storage.region,
  forcePathStyle: true,
  credentials: {
    accessKeyId: storage.accessKey,
    secretAccessKey: storage.secretKey,
  },
});
const objects = async (prefix: string) =>
  (
    (
      await s3.send(
        new ListObjectsV2Command({ Bucket: storage.bucket, Prefix: prefix }),
      )
    ).Contents ?? []
  ).map((o) => ({ key: o.Key!, size: o.Size! }));
const password = 'a long enough password';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('backup and restore jobs', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;
  let serverId: string;
  let prefix: string;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const settled = async (runId: string, minutes: number) => {
    const deadline = performance.now() + minutes * MINUTE;
    for (;;) {
      const [row] = await db.query(
        'SELECT status, log FROM runs WHERE id = $1',
        [runId],
      );
      if (
        !['queued', 'running'].includes(row.status) ||
        performance.now() > deadline
      )
        return row as { status: string; log: string };
      await sleep(1000);
    }
  };
  /**
   * An instance, created through the API. Its creation waits while the queue
   * is paused; with `repository`, the fixture is attached and its key
   * authorized before then.
   */
  const newInstance = async (
    name: string,
    production = false,
    repository = false,
  ) => {
    const created = (
      await request(ctx.http)
        .post(team('/instances'))
        .set('Cookie', owner)
        .send({ name, odooVersion: '17.0', serverId, production })
        .expect(201)
    ).body as {
      instance: { id: string; hostname: string };
      update: { runId: string };
    };
    if (repository) {
      const { deployKey } = (
        await request(ctx.http)
          .post(team(`/instances/${created.instance.id}/repositories`))
          .set('Cookie', owner)
          .send({ url: 'git@testserver:/srv/git/sample_addons.git' })
          .expect(201)
      ).body as { deployKey: string };
      fixture('authorize', deployKey);
    }
    return { ...created.instance, runId: created.update.runId };
  };
  const onServer = async (script: string) => {
    const result = await new SshExec().run(target, ['sh', '-c', script], {
      timeoutMs: 60_000,
    });
    if (result.exitCode !== 0) throw new Error(`${script}\n${result.stderr}`);
    return result.stdout.trim();
  };

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver s3',
      );
    });
    ctx = await createTestApp();
    db = ctx.dataSource;
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await resetDatabase(db);
    await queue.obliterate({ force: true });
    // Paused until the last test: the first two only count jobs, never run them.
    await queue.pause();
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
    prefix = `t031-${Date.now()}`;
    await request(ctx.http)
      .put(team('/backup-storage'))
      .set('Cookie', owner)
      .send({ ...storage, prefix })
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
  }, 2 * MINUTE);

  afterAll(async () => {
    await workers?.close();
    await ctx?.app.close();
  });

  it('queues backups only for running production instances without one in 24 hours', async () => {
    try {
      const fresh = await newInstance('never-backed-up', true);
      const recent = await newInstance('backed-up-recently', true);
      const dev = await newInstance('development');
      const stopped = await newInstance('not-running', true);
      await db.query(
        `UPDATE instances SET status = 'running' WHERE id = ANY($1)`,
        [[fresh.id, recent.id, dev.id]],
      );
      await db.query(`UPDATE instances SET status = 'failed' WHERE id = $1`, [
        stopped.id,
      ]);
      await db.query(
        `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname, kind, key, status, created_at)
         VALUES ($1, $2, $2, 'x', 'x', 'scheduled', 'k1', 'success', now() - interval '1 hour'),
                ($1, $3, $3, 'x', 'x', 'scheduled', 'k2', 'success', now() - interval '25 hours')`,
        [teamId, recent.id, fresh.id],
      );

      const schedule = workers.get(BackupSchedule);
      expect(await schedule.queueDue()).toEqual([fresh.id]);
      // The queued backup counts as one in progress: nothing more on the next hour.
      expect(await schedule.queueDue()).toEqual([]);
      const [queued] = await db.query(
        `SELECT kind, status FROM backups WHERE instance_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [fresh.id],
      );
      expect(queued).toEqual({ kind: 'scheduled', status: 'queued' });
      expect(await queue.getJobCountByTypes('wait')).toBeGreaterThanOrEqual(1);
    } finally {
      await db.query('DELETE FROM backups');
    }
  });

  it('deletes the scheduled backups the policy no longer keeps, from the storage too', async () => {
    const instance = await newInstance('retention', true);
    // 90 daily scheduled backups and one manual one, each with its two objects.
    const now = Date.now();
    const keys: string[] = [];
    for (let i = 0; i < 90; i++) {
      const key = `${prefix}/retention/${instance.id}/${String(i).padStart(2, '0')}`;
      keys.push(key);
      await db.query(
        `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname, kind, key, status, created_at)
         VALUES ($1, $2, $2, 'retention', 'x', 'scheduled', $3, 'success', $4)`,
        [teamId, instance.id, key, new Date(now - i * DAY)],
      );
    }
    const manual = `${prefix}/retention/${instance.id}/manual`;
    await db.query(
      `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname, kind, key, status, created_at)
       VALUES ($1, $2, $2, 'retention', 'x', 'manual', $3, 'success', $4)`,
      [teamId, instance.id, manual, new Date(now - 80 * DAY)],
    );
    for (const key of [...keys, manual])
      for (const file of ['database.dump', 'filestore.tar.gz'])
        await s3.send(
          new PutObjectCommand({
            Bucket: storage.bucket,
            Key: `${key}/${file}`,
            Body: 'x',
          }),
        );

    const policy = await db.manager.findOneByOrFail(BackupStorage, { teamId });
    await workers.get(InstanceBackup).applyRetention(instance.id, policy);

    const rows: { key: string }[] = await db.query(
      `SELECT key FROM backups WHERE instance_id = $1 ORDER BY key`,
      [instance.id],
    );
    // 7 days, plus the weeks and months they do not already cover: between 10 and 14 in all.
    const left = rows.map((r) => r.key);
    expect(left).toContain(manual);
    expect(left).toContain(keys[0]);
    expect(left.length).toBeGreaterThanOrEqual(10);
    expect(left.length).toBeLessThanOrEqual(14);
    const stored = new Set(
      (await objects(`${prefix}/retention/`)).map((o) =>
        o.key.replace(/\/[^/]+$/, ''),
      ),
    );
    expect([...stored].sort()).toEqual(left.sort());
    await db.query('DELETE FROM backups');
  });

  it('the daily prune deletes activity older than 90 days and keeps newer', async () => {
    await db.query(
      `INSERT INTO activities (team_id, kind, message, created_at)
       VALUES ($1, 'member.joined', 'Prune: 91 days old', now() - interval '91 days'),
              ($1, 'member.joined', 'Prune: 89 days old', now() - interval '89 days')`,
      [teamId],
    );
    // The job the daily scheduler adds, through the queue's processor.
    await workers
      .get(EngineProcessor)
      .process({ name: METRICS_PRUNE, data: {} } as Job);
    expect(
      await db.query(
        `SELECT message FROM activities WHERE message LIKE 'Prune: %'`,
      ),
    ).toEqual([{ message: 'Prune: 89 days old' }]);
  });

  it(
    'backs up a production instance and restores its data',
    async () => {
      // The earlier tests' jobs never run: drop them, and forget their runs.
      // Scheduler jobs (metrics, the backup schedule) carry no run and stay.
      for (const job of await queue.getJobs(['wait', 'delayed']))
        if ((job.data as { runId?: string }).runId) await job.remove();
      await db.query(
        `UPDATE runs SET status = 'failed' WHERE status = 'queued'`,
      );
      await queue.resume();
      // Bootstrap (quick when already done): rclone and Odoo's dependencies.
      const [{ id: boot }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'queued') RETURNING id`,
        [serverId],
      );
      await queue.add(
        SERVER_BOOTSTRAP,
        { serverId, runId: boot },
        { jobId: boot },
      );
      expect((await settled(boot, 15)).status).toBe('success');
      // A crashed run may have left instances running: their ports would answer for ours.
      await onServer("sudo -n systemctl stop 'zill-odoo@*' 2>/dev/null; true");

      // A production instance of the fixture, created for real: its
      // repository is attached and its key authorized before its job runs.
      fixture('publish');
      await queue.pause();
      const shop = await newInstance('shop', true, true);
      await queue.resume();
      const deployed = await settled(shop.runId, 20);
      expect(deployed.status, deployed.log.slice(-3000)).toBe('success');
      const { id, hostname } = shop;
      const sql = (query: string) =>
        onServer(
          `sudo -n -u zill_${id} psql -d zill_${id} -tAc ${JSON.stringify(query).replace(/\$/g, '\\$')}`,
        );
      const filestore = `/opt/zill/instances/${id}/data/filestore/zill_${id}`;
      await sql(
        `UPDATE res_company SET name = 'Before the backup' WHERE id = 1`,
      );
      await onServer(
        `sudo -n -u zill_${id} sh -c 'mkdir -p ${filestore}/zz && echo kept > ${filestore}/zz/marker'`,
      );

      // Both objects written under <prefix>/<team>/<instance id>/<UTC time>, the sizes recorded.
      const backup = (
        await request(ctx.http)
          .post(team(`/instances/${id}/backups`))
          .set('Cookie', owner)
          .expect(202)
      ).body as { id: string };
      const [{ run_id: backupRun, key }] = await db.query(
        'SELECT run_id, key FROM backups WHERE id = $1',
        [backup.id],
      );
      expect(key).toMatch(
        new RegExp(`^${prefix}/${teamId}/${id}/\\d{8}T\\d{6}Z$`),
      );
      const backedUp = await settled(backupRun, 10);
      expect(backedUp.status, backedUp.log.slice(-3000)).toBe('success');
      const [row] = await db.query(
        'SELECT status, database_bytes, filestore_bytes FROM backups WHERE id = $1',
        [backup.id],
      );
      const files = await objects(`${key}/`);
      expect(files.map((f) => f.key).sort()).toEqual([
        `${key}/database.dump`,
        `${key}/filestore.tar.gz`,
      ]);
      expect(row).toEqual({
        status: 'success',
        database_bytes: String(
          files.find((f) => f.key.endsWith('database.dump'))!.size,
        ),
        filestore_bytes: String(
          files.find((f) => f.key.endsWith('filestore.tar.gz'))!.size,
        ),
      });

      // Change the data, restore, and the backed-up data is back.
      await sql(
        `UPDATE res_company SET name = 'After the backup' WHERE id = 1`,
      );
      await onServer(`sudo -n rm -f ${filestore}/zz/marker`);
      const { runId: restoreRun } = (
        await request(ctx.http)
          .post(team(`/backups/${backup.id}/restore`))
          .set('Cookie', owner)
          .send({ instanceId: id, confirm: hostname })
          .expect(202)
      ).body as { runId: string };
      const restored = await settled(restoreRun, 10);
      expect(restored.status, restored.log.slice(-3000)).toBe('success');
      expect(await sql('SELECT name FROM res_company WHERE id = 1')).toBe(
        'Before the backup',
      );
      expect(await onServer(`sudo -n cat ${filestore}/zz/marker`)).toBe('kept');
      expect(
        (await db.query('SELECT status FROM instances WHERE id = $1', [id]))[0]
          .status,
      ).toBe('running');
      const login = await viaNginx(hostname);
      expect(login.status).toBe(200);

      // T-041: both outcomes recorded, by who queued them, on the instance and its server.
      const [{ id: ownerId }] = await db.query(
        `SELECT id FROM users WHERE email = 'owner@example.test'`,
      );
      const activity = () =>
        db.query(
          `SELECT kind, actor_id, server_id, related_instance_id FROM activities
           WHERE instance_id = $1 AND (kind LIKE 'backup.%' OR kind LIKE 'restore.%') ORDER BY id`,
          [id],
        );
      await vi.waitFor(async () => expect(await activity()).toHaveLength(4), {
        timeout: 10_000,
        interval: 200,
      });
      const recorded = {
        actor_id: ownerId,
        server_id: serverId,
        related_instance_id: null,
      };
      expect(await activity()).toEqual([
        { kind: 'backup.queued', ...recorded },
        { kind: 'backup.succeeded', ...recorded },
        { kind: 'restore.queued', ...recorded },
        { kind: 'restore.succeeded', ...recorded },
      ]);
      // M14: each success is a notification naming its instance, a restore's
      // too, though its run has no link to it.
      await vi.waitFor(
        async () =>
          expect(
            await db.query(
              `SELECT kind, instance_id, message, link FROM notifications
               WHERE team_id = $1 AND kind IN ('backup_succeeded', 'restore_succeeded') ORDER BY created_at`,
              [teamId],
            ),
          ).toEqual([
            {
              kind: 'backup_succeeded',
              instance_id: id,
              message: expect.stringMatching(
                /^Backup of shop succeeded \(\d+(\.\d)? (bytes|KB|MB|GB)\)$/,
              ),
              link: `/teams/${teamId}/instances/${id}/backups`,
            },
            {
              kind: 'restore_succeeded',
              instance_id: id,
              message: 'Restore into shop succeeded',
              link: `/teams/${teamId}/instances/${id}/backups`,
            },
          ]),
        { timeout: 10_000, interval: 200 },
      );

      // Removed, the instance's backup stays, with its id, name and host name.
      const { runId: removal } = (
        await request(ctx.http)
          .delete(team(`/instances/${id}`))
          .set('Cookie', owner)
          .send({ confirmName: 'shop' })
          .expect(202)
      ).body as { runId: string };
      expect((await settled(removal, 5)).status).toBe('success');
      // The job records its run's success before it deletes the instance.
      await vi.waitFor(
        async () =>
          expect(
            await db.query(
              'SELECT instance_id, source_instance_id, source_name, source_hostname FROM backups WHERE id = $1',
              [backup.id],
            ),
          ).toEqual([
            {
              instance_id: null,
              source_instance_id: id,
              source_name: 'shop',
              source_hostname: hostname,
            },
          ]),
        { timeout: 10_000, interval: 200 },
      );
    },
    40 * MINUTE,
  );
});
