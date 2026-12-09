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
  let projectId: string;
  let otherProjectId: string;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const instanceOf = async (project: string, branch: string) =>
    (
      await ctx.dataSource.query(
        `SELECT i.id, i.hostname FROM instances i JOIN branches b ON b.id = i.branch_id
         WHERE b.project_id = $1 AND b.name = $2`,
        [project, branch],
      )
    )[0] as { id: string; hostname: string };
  const finishedBackup = async () => {
    const res = await request(ctx.http)
      .post(team(`/projects/${projectId}/branches/main/backups`))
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
      ).body.id as string;
    projectId = await newProject('Addons');
    otherProjectId = await newProject('Other');
    for (const p of [projectId, otherProjectId])
      await request(ctx.http)
        .post(team(`/projects/${p}/branches/main/builds`))
        .set('Cookie', owner)
        .expect(202);
    await ctx.dataSource.query(`UPDATE instances SET status = 'running'`);
    await request(ctx.http)
      .patch(team(`/projects/${otherProjectId}/branches/main`))
      .set('Cookie', owner)
      .send({ stage: 'production' })
      .expect(200);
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
      .post(team(`/projects/${projectId}/branches/main/backups`))
      .set('Cookie', admin)
      .expect(202);
    const instance = await instanceOf(projectId, 'main');
    expect(res.body).toMatchObject({
      kind: 'manual',
      status: 'queued',
      instanceId: instance.id,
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
      new RegExp(`^e2e/${teamId}/addons/${instance.id}/\\d{8}T\\d{6}Z$`),
    );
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

  it("restores only for owners, with the host name typed, and never another project's backup into production", async () => {
    const backup = await finishedBackup();
    const target = await instanceOf(projectId, 'main');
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

    const production = await instanceOf(otherProjectId, 'main');
    await restore({
      instanceId: production.id,
      confirm: production.hostname,
    }).expect(409);
  });

  it('lets developers list backups but not make, download or restore them', async () => {
    await request(ctx.http)
      .get(team('/backups'))
      .set('Cookie', developer)
      .expect(200);
    await request(ctx.http)
      .post(team(`/projects/${projectId}/branches/main/backups`))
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
