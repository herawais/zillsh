import { getQueueToken } from '@nestjs/bullmq';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Needs the development S3 store: docker compose -f compose.dev.yml up -d --wait s3
// Workers are off in tests (test-env.ts), so queued jobs stay queued.
const env = process.env as Record<string, string>;
const password = 'a long enough password';
const storage = {
  endpoint: env.ZILL_DEV_S3_ENDPOINT,
  region: env.ZILL_DEV_S3_REGION,
  bucket: env.ZILL_DEV_S3_BUCKET,
  prefix: 'e2e',
  accessKey: env.ZILL_DEV_S3_ACCESS_KEY,
  secretKey: env.ZILL_DEV_S3_SECRET_KEY,
};

describe('backup storage and backups', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let teamId: string;
  // addons: a plain instance; shop: a production one. Both have a database.
  let addons: { id: string; hostname: string };
  let shop: { id: string; hostname: string };

  const team = (path: string) => `/teams/${teamId}${path}`;
  const finishedBackup = async (instance = addons) => {
    const res = await request(ctx.http)
      .post(team(`/instances/${instance.id}/backups`))
      .set('Cookie', owner);
    await ctx.dataSource.query(
      `UPDATE backups SET status = 'success' WHERE id = $1`,
      [res.body.id],
    );
    return res.body as { id: string };
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await queue.obliterate({ force: true });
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
        .send({ name: 'Acme' })
    ).body.id;
    await request(ctx.http)
      .patch(team(''))
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' });
    const join = async (role: string, email: string) => {
      const { token } = (
        await request(ctx.http)
          .post(team('/invites'))
          .set('Cookie', owner)
          .send({ role })
      ).body;
      return sessionCookie(
        await request(ctx.http)
          .post(`/invites/${token}/accept`)
          .send({ name: email, email, password }),
      );
    };
    admin = await join('admin', 'admin@example.test');
    developer = await join('developer', 'dev@example.test');
    const serverId = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'ready' WHERE id = $1`,
      [serverId],
    );
    const newInstance = async (name: string, production: boolean) =>
      (
        await request(ctx.http)
          .post(team('/instances'))
          .set('Cookie', owner)
          .send({ name, odooVersion: '17.0', serverId, production })
          .expect(201)
      ).body.instance as { id: string; hostname: string };
    addons = await newInstance('addons', false);
    shop = await newInstance('shop', true);
    // As if their creation succeeded.
    await ctx.dataSource.query(`UPDATE runs SET status = 'success'`);
    await ctx.dataSource.query(
      `UPDATE instances i SET status = 'running', current_update_id =
         (SELECT id FROM updates WHERE instance_id = i.id)`,
    );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('checks storage access before saving it, and keeps the secret', async () => {
    const refused = await request(ctx.http)
      .put(team('/backup-storage'))
      .set('Cookie', owner)
      .send({ ...storage, secretKey: 'wrong' })
      .expect(422);
    expect(refused.body.message).toMatch(
      /^Zillsh could not write to this storage: /,
    );
    await request(ctx.http)
      .put(team('/backup-storage'))
      .set('Cookie', admin)
      .send(storage)
      .expect(403);

    const saved = await request(ctx.http)
      .put(team('/backup-storage'))
      .set('Cookie', owner)
      .send(storage)
      .expect(200);
    expect(saved.body).toEqual({
      endpoint: storage.endpoint,
      region: storage.region,
      bucket: storage.bucket,
      prefix: 'e2e',
      accessKey: storage.accessKey,
      keepDaily: 7,
      keepWeekly: 4,
      keepMonthly: 3,
    });
    const shown = await request(ctx.http)
      .get(team('/backup-storage'))
      .set('Cookie', developer)
      .expect(200);
    expect(shown.text).not.toContain(storage.secretKey);
    const [row] = await ctx.dataSource.query(
      'SELECT secret_key FROM backup_storages',
    );
    expect(row.secret_key).toMatch(/^v1\./);

    // Updating without the secret keeps the stored one.
    const { secretKey: _omitted, ...withoutSecret } = storage;
    await request(ctx.http)
      .put(team('/backup-storage'))
      .set('Cookie', owner)
      .send({ ...withoutSecret, keepDaily: 3 })
      .expect(200);
  });

  it('queues a manual backup with ids only in the job', async () => {
    const res = await request(ctx.http)
      .post(team(`/instances/${addons.id}/backups`))
      .set('Cookie', admin)
      .expect(202);
    const instance = addons;
    expect(res.body).toMatchObject({
      kind: 'manual',
      status: 'queued',
      instanceId: instance.id,
      name: 'addons',
      hostname: instance.hostname,
    });
    const job = await queue.getJob(res.body.runId);
    expect(job?.name).toBe('instance.backup');
    expect(job?.data).toEqual({ backupId: res.body.id, runId: res.body.runId });
    const [backup] = await ctx.dataSource.query(
      'SELECT key FROM backups WHERE id = $1',
      [res.body.id],
    );
    expect(backup.key).toMatch(
      new RegExp(`^e2e/${teamId}/${instance.id}/\\d{8}T\\d{6}Z$`),
    );
    // The instance's own list, and another team's id or an instance being created.
    const own = await request(ctx.http)
      .get(team(`/instances/${addons.id}/backups`))
      .set('Cookie', developer)
      .expect(200);
    expect(own.body.map((b: { id: string }) => b.id)).toEqual([res.body.id]);
    await request(ctx.http)
      .post(team('/instances/zzzzzzzz/backups'))
      .set('Cookie', owner)
      .expect(404);
  });

  it('keeps a backup listed, with its instance id, name and host name, after the instance is removed', async () => {
    const backup = await finishedBackup();
    await ctx.dataSource.query(
      `INSERT INTO instances (id, team_id, name, server_id, odoo_version, hostname, status, http_port, gevent_port)
       SELECT 'gone0001', team_id, 'gone', server_id, odoo_version, 'gone.zill.test', 'running', 8900, 8901
       FROM instances WHERE id = $1`,
      [addons.id],
    );
    await ctx.dataSource.query(
      `UPDATE backups SET instance_id = 'gone0001', source_instance_id = 'gone0001',
         source_name = 'gone', source_hostname = 'gone.zill.test' WHERE id = $1`,
      [backup.id],
    );
    await ctx.dataSource.query(`DELETE FROM instances WHERE id = 'gone0001'`);
    const listed = (
      await request(ctx.http)
        .get(team('/backups?q=gone'))
        .set('Cookie', owner)
        .expect(200)
    ).body;
    expect(listed).toEqual([
      expect.objectContaining({
        id: backup.id,
        instanceId: null,
        name: 'gone',
        hostname: 'gone.zill.test',
      }),
    ]);
  });

  it('hands out download links that fetch the backup files', async () => {
    const backup = await finishedBackup();
    const [{ key }] = await ctx.dataSource.query(
      'SELECT key FROM backups WHERE id = $1',
      [backup.id],
    );
    const s3 = new S3Client({
      endpoint: storage.endpoint,
      region: storage.region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: storage.accessKey,
        secretAccessKey: storage.secretKey,
      },
    });
    await s3.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: `${key}/database.dump`,
        Body: 'database bytes',
      }),
    );
    await s3.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: `${key}/filestore.tar.gz`,
        Body: 'filestore bytes',
      }),
    );
    s3.destroy();

    const links = await request(ctx.http)
      .get(team(`/backups/${backup.id}/download`))
      .set('Cookie', admin)
      .expect(200);
    expect(links.body.expiresInSeconds).toBe(900);
    expect(await (await fetch(links.body.database)).text()).toBe(
      'database bytes',
    );
    expect(await (await fetch(links.body.filestore)).text()).toBe(
      'filestore bytes',
    );
  });

  it("restores only for owners, with the host name typed, and never another instance's backup into production", async () => {
    const backup = await finishedBackup();
    const target = addons;
    const restore = (body: object, cookie = owner) =>
      request(ctx.http)
        .post(team(`/backups/${backup.id}/restore`))
        .set('Cookie', cookie)
        .send(body);

    await restore({ instanceId: target.id, confirm: 'wrong.zill.test' }).expect(
      400,
    );
    await restore(
      { instanceId: target.id, confirm: target.hostname },
      admin,
    ).expect(403);
    const queued = await restore({
      instanceId: target.id,
      confirm: target.hostname,
    }).expect(202);
    const job = await queue.getJob(queued.body.runId);
    expect(job?.name).toBe('instance.restore');
    expect(job?.data).toEqual({
      backupId: backup.id,
      instanceId: target.id,
      runId: queued.body.runId,
    });

    const into = await restore({
      instanceId: shop.id,
      confirm: shop.hostname,
    }).expect(409);
    expect(into.body.message).toMatch(/own backups/);
    // Its own backup is fine.
    const own = await finishedBackup(shop);
    await request(ctx.http)
      .post(team(`/backups/${own.id}/restore`))
      .set('Cookie', owner)
      .send({ instanceId: shop.id, confirm: shop.hostname })
      .expect(202);
    // Not while an update of the instance waits.
    await request(ctx.http)
      .post(team(`/instances/${addons.id}/updates`))
      .set('Cookie', owner)
      .send({})
      .expect(202);
    const busy = await restore({
      instanceId: target.id,
      confirm: target.hostname,
    }).expect(409);
    expect(busy.body.message).toMatch(/update/);
    // Another team's instance is not found.
    await restore({ instanceId: 'zzzzzzzz', confirm: 'x' }).expect(404);
  });

  it('lets developers list backups but not make, download or restore them', async () => {
    await request(ctx.http)
      .get(team('/backups'))
      .set('Cookie', developer)
      .expect(200);
    await request(ctx.http)
      .post(team(`/instances/${addons.id}/backups`))
      .set('Cookie', developer)
      .expect(403);
    const backup = await finishedBackup();
    await request(ctx.http)
      .get(team(`/backups/${backup.id}/download`))
      .set('Cookie', developer)
      .expect(403);
    await request(ctx.http)
      .post(team(`/backups/${backup.id}/restore`))
      .set('Cookie', developer)
      .send({ instanceId: 'abcdefgh', confirm: 'x' })
      .expect(403);
  });
});
