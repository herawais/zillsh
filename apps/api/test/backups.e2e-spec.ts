import { getQueueToken } from '@nestjs/bullmq';
import {
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { BackupStorage } from '../src/modules/backups/entities.js';
import { BackupStores } from '../src/modules/backups/stores.js';
import { SecretBox } from '../src/modules/secrets/secret-box.js';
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

describe('an S3 backup storage and backups', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let teamId: string;
  // addons: a plain instance; shop: a production one. Both have a database.
  let addons: { id: string; hostname: string };
  let shop: { id: string; hostname: string };
  let serverId: string;
  let secrets: SecretBox;
  const sql = (query: string, params: unknown[] = []) =>
    ctx.dataSource.query(query, params);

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
    secrets = ctx.app.get(SecretBox);
    serverId = (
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

  it('checks S3 access before saving a storage, and keeps the secret', async () => {
    const add = (body: object, cookie = owner) =>
      request(ctx.http)
        .post(team('/backup-storages'))
        .set('Cookie', cookie)
        .send({ name: 'Backups', kind: 's3', ...body });
    const refused = await add({
      s3: { ...storage, secretKey: 'wrong' },
    }).expect(422);
    expect(refused.body.message).toMatch(
      /^Zillsh could not write to this storage: /,
    );
    await add({ s3: storage }, developer).expect(403);

    const saved = (await add({ s3: storage }, admin).expect(201)).body;
    expect(saved).toEqual({
      id: expect.any(String),
      name: 'Backups',
      kind: 's3',
      isDefault: true,
      status: 'ready',
      runId: null,
      s3: {
        endpoint: storage.endpoint,
        region: storage.region,
        bucket: storage.bucket,
        prefix: 'e2e',
        accessKey: storage.accessKey,
      },
      sftp: null,
      serverFolder: null,
      keepDaily: 7,
      keepWeekly: 4,
      keepMonthly: 3,
      backups: 0,
      createdAt: expect.any(String),
    });
    const shown = await request(ctx.http)
      .get(team('/backup-storages'))
      .set('Cookie', developer)
      .expect(200);
    expect(shown.text).not.toContain(storage.secretKey);
    const [row] = await ctx.dataSource.query(
      'SELECT secret_key FROM backup_storages',
    );
    expect(row.secret_key).toMatch(/^v1\./);

    // A change without the secret keeps the stored one, and still checks access.
    const { secretKey: _omitted, ...withoutSecret } = storage;
    await request(ctx.http)
      .patch(team(`/backup-storages/${saved.id}`))
      .set('Cookie', owner)
      .send({ s3: withoutSecret, keepDaily: 3 })
      .expect(200);
    await request(ctx.http)
      .patch(team(`/backup-storages/${saved.id}`))
      .set('Cookie', owner)
      .send({ s3: { ...storage, secretKey: 'wrong' } })
      .expect(422);
    const [kept] = await ctx.dataSource.query(
      'SELECT secret_key, keep_daily FROM backup_storages',
    );
    expect(kept).toEqual({ secret_key: row.secret_key, keep_daily: 3 });
  });

  it('queues a manual backup with ids only in the job', async () => {
    const res = await request(ctx.http)
      .post(team(`/instances/${addons.id}/backups`))
      .set('Cookie', admin)
      .expect(202);
    const instance = addons;
    expect(res.body).toMatchObject({
      kind: 'manual',
      // With the filestore unless asked otherwise.
      filestore: true,
      odooVersion: '17.0',
      status: 'queued',
      instanceId: instance.id,
      name: 'addons',
      hostname: instance.hostname,
      storageId: expect.any(String),
      storageName: 'Backups',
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
    expect(links.body).toMatchObject({
      expiresInSeconds: 900,
      streamed: false,
      // No zip before an export built it.
      zip: null,
      zipBytes: null,
      zipRunId: null,
      zipBuilding: false,
    });
    // An S3 backup's files aren't streamed through the API.
    await request(ctx.http)
      .get(team(`/backups/${backup.id}/files/database.dump`))
      .set('Cookie', admin)
      .expect(409);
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

  // T-124 (decision 0015): the choice, the record, Odoo's zip, and a new instance from a backup.
  const commit = 'c'.repeat(40);
  const conf = 'workers = 2\nsmtp_password = s3cret-smtp\n';
  const url = 'git@github.com:acme/addons.git';
  let repositoryId: string;
  let deployKey: string;
  let storedConf: string;

  it('backs up the database only when asked, and records what the instance runs', async () => {
    // addons as if its last update deployed one repository, with settings of its own.
    ({ id: repositoryId, deployKey } = (
      await request(ctx.http)
        .post(team(`/instances/${addons.id}/repositories`))
        .set('Cookie', owner)
        .send({ url })
        .expect(201)
    ).body as { id: string; deployKey: string });
    await sql(`UPDATE repositories SET deployed_commit = $2 WHERE id = $1`, [
      repositoryId,
      commit,
    ]);
    await sql(
      `UPDATE updates SET repositories = $2::jsonb
       WHERE id = (SELECT current_update_id FROM instances WHERE id = $1)`,
      [
        addons.id,
        JSON.stringify([
          {
            id: repositoryId,
            name: 'acme/addons',
            branch: 'main',
            commit,
            commitMessage: 'Add the module',
          },
        ]),
      ],
    );
    storedConf = secrets.encrypt(conf);
    await sql(
      `INSERT INTO settings_versions (instance_id, kind, text, status)
       VALUES ($1, 'odoo_conf', $2, 'applied'), ($1, 'requirements', 'tabulate==0.9.0\n', 'applied')`,
      [addons.id, storedConf],
    );

    await request(ctx.http)
      .post(team(`/instances/${addons.id}/backups`))
      .set('Cookie', admin)
      .send({ filestore: 'no' })
      .expect(400);
    const res = await request(ctx.http)
      .post(team(`/instances/${addons.id}/backups`))
      .set('Cookie', admin)
      .send({ filestore: false })
      .expect(202);
    expect(res.body).toMatchObject({
      filestore: false,
      odooVersion: '17.0',
      status: 'queued',
    });
    expect(res.text).not.toContain('s3cret-smtp');
    expect(
      await sql(
        'SELECT filestore, odoo_version, repositories, odoo_conf, requirements FROM backups WHERE id = $1',
        [res.body.id],
      ),
    ).toEqual([
      {
        filestore: false,
        odoo_version: '17.0',
        repositories: [
          {
            id: repositoryId,
            name: 'acme/addons',
            url,
            kind: 'addons',
            branch: 'main',
            commit,
            submoduleKeyIds: [],
          },
        ],
        // Still encrypted, as the instance's own.
        odoo_conf: storedConf,
        requirements: 'tabulate==0.9.0\n',
      },
    ]);
    const job = await queue.getJob(res.body.runId);
    expect(job?.data).toEqual({ backupId: res.body.id, runId: res.body.runId });
    // Listed as database only, for every role.
    const listed = await request(ctx.http)
      .get(team(`/instances/${addons.id}/backups`))
      .set('Cookie', developer)
      .expect(200);
    expect(
      listed.body.find((b: { id: string }) => b.id === res.body.id),
    ).toMatchObject({ filestore: false, filestoreBytes: null });
    expect(listed.text).not.toContain('s3cret-smtp');
  });

  it("builds Odoo's zip once, on the instance's server, links to it, and deletes it with the backup", async () => {
    const dbOnly = (
      await request(ctx.http)
        .post(team(`/instances/${addons.id}/backups`))
        .set('Cookie', owner)
        .send({ filestore: false })
        .expect(202)
    ).body as { id: string };
    await sql(`UPDATE backups SET status = 'success' WHERE id = $1`, [
      dbOnly.id,
    ]);
    const exportOf = (id: string, cookie = admin) =>
      request(ctx.http)
        .post(team(`/backups/${id}/export`))
        .set('Cookie', cookie);
    expect((await exportOf(dbOnly.id).expect(409)).body.message).toMatch(
      /database-only/,
    );
    const onlyDump = await request(ctx.http)
      .get(team(`/backups/${dbOnly.id}/download`))
      .set('Cookie', admin)
      .expect(200);
    expect(onlyDump.body).toMatchObject({
      database: expect.any(String),
      filestore: null,
      zip: null,
    });
    const unfinished = (
      await request(ctx.http)
        .post(team(`/instances/${addons.id}/backups`))
        .set('Cookie', owner)
        .expect(202)
    ).body as { id: string };
    await exportOf(unfinished.id).expect(409);
    await exportOf(unfinished.id, developer).expect(403);

    const full = await finishedBackup();
    const first = await exportOf(full.id).expect(202);
    expect(first.body).toEqual({ runId: expect.any(String), built: false });
    const job = await queue.getJob(first.body.runId);
    expect(job?.name).toBe('backup.export');
    expect(job?.data).toEqual({ backupId: full.id, runId: first.body.runId });
    expect(
      await sql('SELECT server_id, playbook, status FROM runs WHERE id = $1', [
        first.body.runId,
      ]),
    ).toEqual([
      { server_id: serverId, playbook: 'backup_export', status: 'queued' },
    ]);
    // Asked again while it waits: the same run.
    expect((await exportOf(full.id).expect(202)).body).toEqual(first.body);
    const download = () =>
      request(ctx.http)
        .get(team(`/backups/${full.id}/download`))
        .set('Cookie', admin)
        .expect(200)
        .then((r) => r.body as Record<string, unknown>);
    expect(await download()).toMatchObject({
      zip: null,
      zipRunId: first.body.runId,
      zipServerId: serverId,
      zipBuilding: true,
    });

    // Built: linked, and nothing more is queued.
    const [{ key }] = await sql('SELECT key FROM backups WHERE id = $1', [
      full.id,
    ]);
    const s3 = new S3Client({
      endpoint: storage.endpoint,
      region: storage.region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: storage.accessKey,
        secretAccessKey: storage.secretKey,
      },
    });
    for (const file of ['database.dump', 'filestore.tar.gz', 'odoo.zip'])
      await s3.send(
        new PutObjectCommand({
          Bucket: storage.bucket,
          Key: `${key}/${file}`,
          Body: `${file} bytes`,
        }),
      );
    await sql(`UPDATE runs SET status = 'success' WHERE id = $1`, [
      first.body.runId,
    ]);
    await sql(`UPDATE backups SET zip_bytes = 14 WHERE id = $1`, [full.id]);
    expect((await exportOf(full.id).expect(200)).body).toEqual({
      runId: first.body.runId,
      built: true,
    });
    const built = await download();
    expect(built).toMatchObject({ zipBytes: 14, zipBuilding: false });
    expect(await (await fetch(built.zip as string)).text()).toBe(
      'odoo.zip bytes',
    );

    // Deleted with its backup, as the database and filestore are.
    const held = await ctx.dataSource.manager.findOneByOrFail(BackupStorage, {
      teamId,
    });
    await ctx.app.get(BackupStores).deleteBackups(held, [key]);
    const left = await s3.send(
      new ListObjectsV2Command({ Bucket: storage.bucket, Prefix: `${key}/` }),
    );
    s3.destroy();
    expect(left.Contents ?? []).toEqual([]);

    // A removed instance's backup is built on the team's ready server.
    const orphan = await finishedBackup();
    await sql(`UPDATE backups SET instance_id = NULL WHERE id = $1`, [
      orphan.id,
    ]);
    const fromOrphan = await exportOf(orphan.id).expect(202);
    expect(
      await sql('SELECT server_id FROM runs WHERE id = $1', [
        fromOrphan.body.runId,
      ]),
    ).toEqual([{ server_id: serverId }]);
  });

  it('starts a new instance from a backup: its version, repositories at its commits and settings, restored, with no admin password', async () => {
    const backup = await finishedBackup();
    const preview = (cookie = admin, id = backup.id) =>
      request(ctx.http)
        .get(team(`/backups/${id}/instance`))
        .set('Cookie', cookie);
    const shown = await preview().expect(200);
    expect(shown.body).toEqual({
      backupId: backup.id,
      odooVersion: '17.0',
      filestore: true,
      recorded: true,
      repositories: [
        {
          name: 'acme/addons',
          url,
          kind: 'addons',
          branch: 'main',
          commit,
          missing: false,
        },
      ],
      settings: true,
    });
    expect(shown.text).not.toContain('s3cret-smtp');
    await preview(developer).expect(403);

    const create = (body: object, cookie = admin) =>
      request(ctx.http)
        .post(team('/instances'))
        .set('Cookie', cookie)
        .send({ serverId, backupId: backup.id, ...body });
    expect(
      (await create({ name: 'from-backup', odooVersion: '16.0' }).expect(400))
        .body.message,
    ).toMatch(/Odoo 17\.0/);
    await create({ name: 'from-backup', language: 'fr_FR' }).expect(400);
    await create({ name: 'from-backup' }, developer).expect(403);

    const created = await create({
      name: 'from-backup',
      odooVersion: '17.0',
    }).expect(201);
    expect(created.body).toMatchObject({
      adminPassword: null,
      missingRepositories: [],
      instance: { odooVersion: '17.0', production: false, status: 'creating' },
      update: {
        trigger: 'create',
        database: 'restore',
        backupId: backup.id,
        upgrade: 'none',
        status: 'queued',
      },
    });
    const { instance, update } = created.body as {
      instance: { id: string };
      update: { id: string; runId: string };
    };
    const job = await queue.getJob(update.runId);
    expect(job?.name).toBe('instance.update');
    expect(job?.data).toEqual({ updateId: update.id, runId: update.runId });
    expect(
      await sql('SELECT admin_password, to_heads FROM updates WHERE id = $1', [
        update.id,
      ]),
    ).toEqual([{ admin_password: null, to_heads: false }]);
    // The repository with the same deploy key, aimed at the backup's commit.
    const repositories = (
      await request(ctx.http)
        .get(team(`/instances/${instance.id}/repositories`))
        .set('Cookie', owner)
        .expect(200)
    ).body as Record<string, unknown>[];
    expect(repositories).toEqual([
      expect.objectContaining({
        url,
        kind: 'addons',
        position: 1,
        branch: 'main',
        target: commit,
        deployedCommit: null,
        deployKey,
      }),
    ]);
    expect(repositories[0].id).not.toBe(repositoryId);
    // Its settings, as applied versions: odoo.conf in clear for owners.
    const settings = (kind: string) =>
      request(ctx.http)
        .get(team(`/instances/${instance.id}/settings/${kind}`))
        .set('Cookie', owner)
        .expect(200)
        .then((r) => (r.body as { text: string }).text);
    expect(await settings('odoo-conf')).toBe(conf);
    expect(await settings('requirements')).toBe('tabulate==0.9.0\n');
    expect(
      await sql(
        `SELECT text FROM settings_versions WHERE instance_id = $1 AND kind = 'odoo_conf'`,
        [instance.id],
      ),
    ).toEqual([{ text: storedConf }]);
    const [queuedActivity] = await sql(
      `SELECT message, related_instance_id FROM activities WHERE instance_id = $1 AND kind = 'update.queued'`,
      [instance.id],
    );
    expect(queuedActivity).toEqual({
      message: 'Creation of from-backup from a backup of addons queued',
      related_instance_id: addons.id,
    });

    // A failed creation is retried as a restore, never keep or create.
    await sql(`UPDATE runs SET status = 'failed' WHERE id = $1`, [
      update.runId,
    ]);
    await sql(`UPDATE instances SET status = 'failed' WHERE id = $1`, [
      instance.id,
    ]);
    const retry = await request(ctx.http)
      .post(team(`/instances/${instance.id}/updates`))
      .set('Cookie', admin)
      .send({ upgrade: 'all' })
      .expect(202);
    expect(retry.body.adminPassword).toBeUndefined();
    expect(retry.body.update).toMatchObject({
      trigger: 'manual',
      database: 'restore',
      backupId: backup.id,
      upgrade: 'none',
    });
    // Its backup deleted, there is nothing to retry.
    await sql(`UPDATE runs SET status = 'failed' WHERE id = $1`, [
      retry.body.update.runId,
    ]);
    await sql(`DELETE FROM backups WHERE id = $1`, [backup.id]);
    expect(
      (
        await request(ctx.http)
          .post(team(`/instances/${instance.id}/updates`))
          .set('Cookie', admin)
          .send({})
          .expect(409)
      ).body.message,
    ).toMatch(/was deleted/);
  });

  it('leaves out a repository no longer in the team, and names it', async () => {
    const backup = await finishedBackup();
    const gone = 'git@github.com:acme/gone.git';
    await sql(
      `UPDATE backups SET repositories = repositories || $2::jsonb WHERE id = $1`,
      [
        backup.id,
        JSON.stringify([
          {
            id: 'gone0003',
            name: 'acme/gone',
            url: gone,
            kind: 'addons',
            branch: 'main',
            commit,
          },
        ]),
      ],
    );
    const shown = await request(ctx.http)
      .get(team(`/backups/${backup.id}/instance`))
      .set('Cookie', owner)
      .expect(200);
    expect(
      (shown.body.repositories as { url: string; missing: boolean }[]).map(
        (r) => [r.url, r.missing],
      ),
    ).toEqual([
      [url, false],
      [gone, true],
    ]);
    const created = await request(ctx.http)
      .post(team('/instances'))
      .set('Cookie', owner)
      .send({ name: 'without-gone', serverId, backupId: backup.id })
      .expect(201);
    expect(created.body.missingRepositories).toEqual([
      {
        name: 'acme/gone',
        url: gone,
        kind: 'addons',
        branch: 'main',
        commit,
        missing: true,
      },
    ]);
    expect(
      await sql('SELECT url FROM repositories WHERE instance_id = $1', [
        created.body.instance.id,
      ]),
    ).toEqual([{ url }]);
  });

  it('fills an old backup from its instance, or asks for the version once that instance is gone', async () => {
    const backup = await finishedBackup();
    // As a backup from before T-124: nothing recorded.
    await sql(
      `UPDATE backups SET odoo_version = NULL, repositories = NULL, odoo_conf = NULL, requirements = NULL WHERE id = $1`,
      [backup.id],
    );
    const preview = () =>
      request(ctx.http)
        .get(team(`/backups/${backup.id}/instance`))
        .set('Cookie', owner)
        .expect(200)
        .then((r) => r.body as Record<string, unknown>);
    expect(await preview()).toMatchObject({
      recorded: false,
      odooVersion: '17.0',
      repositories: [expect.objectContaining({ url, commit, missing: false })],
      settings: true,
    });
    // Its instance removed: no version, no repositories.
    await sql(`UPDATE backups SET instance_id = NULL WHERE id = $1`, [
      backup.id,
    ]);
    expect(await preview()).toMatchObject({
      recorded: false,
      odooVersion: null,
      repositories: [],
      settings: false,
    });
    const create = (body: object) =>
      request(ctx.http)
        .post(team('/instances'))
        .set('Cookie', owner)
        .send({ name: 'from-old', serverId, backupId: backup.id, ...body });
    expect((await create({}).expect(400)).body.message).toMatch(
      /odooVersion is required/,
    );
    const created = await create({ odooVersion: '18.0' }).expect(201);
    expect(created.body).toMatchObject({
      instance: { odooVersion: '18.0' },
      update: { database: 'restore' },
      missingRepositories: [],
    });
  });

  it("refuses another team's backup, and one that hasn't finished", async () => {
    const otherTeam = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Other' })
        .expect(201)
    ).body.id as string;
    const backup = await finishedBackup();
    await request(ctx.http)
      .get(`/teams/${otherTeam}/backups/${backup.id}/instance`)
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http)
      .post(`/teams/${otherTeam}/instances`)
      .set('Cookie', owner)
      .send({ name: 'stolen', serverId, backupId: backup.id })
      .expect(404);
    await request(ctx.http)
      .post(`/teams/${otherTeam}/backups/${backup.id}/export`)
      .set('Cookie', owner)
      .expect(404);
    const queued = (
      await request(ctx.http)
        .post(team(`/instances/${addons.id}/backups`))
        .set('Cookie', owner)
        .expect(202)
    ).body as { id: string };
    await request(ctx.http)
      .get(team(`/backups/${queued.id}/instance`))
      .set('Cookie', owner)
      .expect(409);
    await request(ctx.http)
      .post(team('/instances'))
      .set('Cookie', owner)
      .send({ name: 'too-early', serverId, backupId: queued.id })
      .expect(409);
  });
});
