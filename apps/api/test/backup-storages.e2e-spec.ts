import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { SecretBox } from '../src/modules/secrets/secret-box.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// T-093. Needs the development S3 store for the S3 storage:
//   docker compose -f compose.dev.yml up -d --wait s3
// Workers are off in tests (test-env.ts), so queued jobs stay queued.
const env = process.env as Record<string, string>;
const password = 'a long enough password';
const s3 = {
  endpoint: env.ZILL_DEV_S3_ENDPOINT,
  region: env.ZILL_DEV_S3_REGION,
  bucket: env.ZILL_DEV_S3_BUCKET,
  prefix: 't093',
  accessKey: env.ZILL_DEV_S3_ACCESS_KEY,
  secretKey: env.ZILL_DEV_S3_SECRET_KEY,
};
const sftp = {
  host: 'u1.storage.invalid',
  port: 23,
  user: 'u1',
  path: 'backups',
};
const SFTP_PASSWORD = 'the storage box password';

describe('backup storages', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let teamId: string;
  let otherTeamId: string;
  let serverId: string;
  let shop: string;
  let crm: string;
  // The migrated S3 storage, the team's default, and an SFTP one.
  let backups: string;
  let box: string;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const sql = (query: string, params: unknown[] = []) =>
    ctx.dataSource.query(query, params) as Promise<Record<string, unknown>[]>;
  const add = (body: object, cookie = owner) =>
    request(ctx.http)
      .post(team('/backup-storages'))
      .set('Cookie', cookie)
      .send(body);
  const change = (id: string, body: object, cookie = owner) =>
    request(ctx.http)
      .patch(team(`/backup-storages/${id}`))
      .set('Cookie', cookie)
      .send(body);
  const remove = (id: string, body: object = {}, cookie = owner) =>
    request(ctx.http)
      .delete(team(`/backup-storages/${id}`))
      .set('Cookie', cookie)
      .send(body);
  const list = async (cookie = owner) =>
    (
      await request(ctx.http)
        .get(team('/backup-storages'))
        .set('Cookie', cookie)
        .expect(200)
    ).body as { id: string; name: string; isDefault: boolean }[];
  const pick = (instanceId: string, backupStorageId: string | null) =>
    request(ctx.http)
      .patch(team(`/instances/${instanceId}`))
      .set('Cookie', owner)
      .send({ backupStorageId });
  const backUp = (instanceId: string) =>
    request(ctx.http)
      .post(team(`/instances/${instanceId}/backups`))
      .set('Cookie', owner);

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
    const newTeam = async (name: string) =>
      (
        await request(ctx.http)
          .post('/teams')
          .set('Cookie', owner)
          .send({ name })
      ).body.id as string;
    teamId = await newTeam('Acme');
    otherTeamId = await newTeam('Other');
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
    serverId = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
    await sql(`UPDATE servers SET status = 'ready' WHERE id = $1`, [serverId]);
    const newInstance = async (name: string) =>
      (
        await request(ctx.http)
          .post(team('/instances'))
          .set('Cookie', owner)
          .send({ name, odooVersion: '17.0', serverId })
          .expect(201)
      ).body.instance.id as string;
    shop = await newInstance('shop');
    crm = await newInstance('crm');
    // As if their creation succeeded.
    await sql(`UPDATE runs SET status = 'success'`);
    await sql(
      `UPDATE instances i SET status = 'running', current_update_id =
         (SELECT id FROM updates WHERE instance_id = i.id)`,
    );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('migrates the one storage a team had: "Backups", its default, holding its backups, followed by every instance', async () => {
    // T-104's Integrations, T-107's LoginLinks, T-110's CloudProviders, T-121's Restores, T-124's BackupsLikeOdoo, T-132's Clusters, T-133's ClusterInstances, T-137's DatabaseNames and T-147's SubmoduleKeys come after it: undone and run again too.
    expect(ctx.dataSource.migrations.slice(-10).map((m) => m.name)).toEqual([
      'BackupStorages1797252602580',
      'Integrations1797519737908',
      'LoginLinks1797529920237',
      'CloudProviders1797612000000',
      'Restores1797708666675',
      'BackupsLikeOdoo1797879184704',
      'Clusters1798003200000',
      'ClusterInstances1798020000000',
      'DatabaseNames1798100000000',
      'SubmoduleKeys1798188898981',
    ]);
    for (let i = 0; i < 10; i++) await ctx.dataSource.undoLastMigration();
    // The team's storage and a backup, as T-030 stored them.
    const secret = ctx.app.get(SecretBox).encrypt(s3.secretKey);
    await sql(
      `INSERT INTO backup_storages (team_id, endpoint, region, bucket, prefix, access_key, secret_key, keep_daily)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 5)`,
      [
        teamId,
        s3.endpoint,
        s3.region,
        s3.bucket,
        s3.prefix,
        s3.accessKey,
        secret,
      ],
    );
    const [old] = await sql(
      `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname, kind, key, status)
       VALUES ($1, $2, $2, 'shop', 'shop.zill.test', 'manual', $3, 'success') RETURNING id`,
      [teamId, shop, `t093/${teamId}/${shop}/20261201T000000Z`],
    );

    await ctx.dataSource.runMigrations();
    const storages = await list(developer);
    expect(storages).toEqual([
      expect.objectContaining({
        name: 'Backups',
        kind: 's3',
        isDefault: true,
        status: 'ready',
        s3: {
          endpoint: s3.endpoint,
          region: s3.region,
          bucket: s3.bucket,
          prefix: s3.prefix,
          accessKey: s3.accessKey,
        },
        keepDaily: 5,
        backups: 1,
      }),
    ]);
    backups = storages[0].id;
    expect(await sql('SELECT secret_key FROM backup_storages')).toEqual([
      { secret_key: secret },
    ]);
    expect(
      await sql('SELECT storage_id FROM backups WHERE id = $1', [old.id]),
    ).toEqual([{ storage_id: backups }]);
    expect(
      await sql('SELECT DISTINCT backup_storage_id FROM instances'),
    ).toEqual([{ backup_storage_id: null }]);
    const listed = await request(ctx.http)
      .get(team('/backups'))
      .set('Cookie', developer)
      .expect(200);
    expect(listed.body).toEqual([
      expect.objectContaining({ storageId: backups, storageName: 'Backups' }),
    ]);

    // Down gives the team its one storage back, as it was; up again, the same.
    await ctx.dataSource.undoLastMigration();
    expect(
      await sql('SELECT team_id, prefix, keep_daily FROM backup_storages'),
    ).toEqual([{ team_id: teamId, prefix: 't093', keep_daily: 5 }]);
    await ctx.dataSource.runMigrations();
    backups = (await list())[0].id;
    await sql('DELETE FROM backups');
  });

  it('lets every role read storages, owners and admins change them, and never returns a secret', async () => {
    await add({ name: 'Box', kind: 'sftp', sftp }, developer).expect(403);
    const added = (
      await add(
        {
          name: 'Box',
          kind: 'sftp',
          sftp: { ...sftp, password: SFTP_PASSWORD },
        },
        admin,
      ).expect(201)
    ).body;
    box = added.id;
    expect(added).toEqual({
      id: expect.any(String),
      name: 'Box',
      kind: 'sftp',
      isDefault: false,
      status: 'untested',
      runId: null,
      s3: null,
      sftp: { ...sftp, auth: 'password', hostKeyFingerprint: null },
      serverFolder: null,
      keepDaily: 7,
      keepWeekly: 4,
      keepMonthly: 3,
      backups: 0,
      createdAt: expect.any(String),
    });
    const publicKey = await request(ctx.http)
      .get(team(`/backup-storages/${box}/public-key`))
      .set('Cookie', developer)
      .expect(200);
    expect(publicKey.body.publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+/]+=* /);
    await request(ctx.http)
      .get(team(`/backup-storages/${backups}/public-key`))
      .set('Cookie', owner)
      .expect(404);

    // Encrypted at rest, and in no answer.
    const [row] = await sql(
      'SELECT private_key, password FROM backup_storages WHERE id = $1',
      [box],
    );
    expect(row.private_key).toMatch(/^v1\./);
    expect(row.password).toMatch(/^v1\./);
    const shown = await request(ctx.http)
      .get(team('/backup-storages'))
      .set('Cookie', developer)
      .expect(200);
    for (const secret of [SFTP_PASSWORD, s3.secretKey, 'PRIVATE KEY', 'v1.'])
      expect(shown.text).not.toContain(secret);
    await request(ctx.http)
      .get(team(`/backup-storages/${box}`))
      .set('Cookie', developer)
      .expect(200);

    // Back to the key; the password goes.
    expect(
      (await change(box, { sftp: { password: null } }, admin).expect(200)).body
        .sftp.auth,
    ).toBe('key');
    expect(
      await sql('SELECT password FROM backup_storages WHERE id = $1', [box]),
    ).toEqual([{ password: null }]);
    await change(box, { name: 'Nope' }, developer).expect(403);
    await remove(box, {}, developer).expect(403);
    // Another team's storage is not found.
    await request(ctx.http)
      .get(`/teams/${otherTeamId}/backup-storages/${box}`)
      .set('Cookie', owner)
      .expect(404);
  });

  it('asks for an SFTP password again before it goes to another host or port', async () => {
    const vault = (
      await add({
        name: 'Vault',
        kind: 'sftp',
        sftp: { ...sftp, password: SFTP_PASSWORD },
      }).expect(201)
    ).body.id as string;
    const stored = async () =>
      (
        await sql(
          'SELECT host, port, password FROM backup_storages WHERE id = $1',
          [vault],
        )
      )[0];
    const before = await stored();

    // The name, the user, the folder, and the same host and port sent back: nothing is asked.
    await change(vault, {
      name: 'Vault 2',
      sftp: { ...sftp, user: 'u2', path: 'elsewhere' },
    }).expect(200);
    expect(await stored()).toEqual(before);

    // Another host or port: refused, in words the form shows under Password, and nothing changes.
    for (const moved of [
      { host: 'other.storage.invalid' },
      { port: 2222 },
      { host: 'other.storage.invalid', port: 2222, user: 'u3' },
    ])
      expect(
        (await change(vault, { sftp: moved }).expect(400)).body.message,
      ).toBe(
        'sftp.password must be entered again to change the host or port: the stored one is for u1.storage.invalid port 23 only',
      );
    expect(await stored()).toEqual(before);

    // With a password it moves, and the new one is stored.
    await change(vault, {
      sftp: { host: 'other.storage.invalid', password: 'another password' },
    }).expect(200);
    const moved = await stored();
    expect(moved.host).toBe('other.storage.invalid');
    expect(moved.password).not.toBe(before.password);
    // Back to the key, it moves too; and a key's storage moves freely.
    expect(
      (
        await change(vault, { sftp: { port: 2222, password: null } }).expect(
          200,
        )
      ).body.sftp,
    ).toMatchObject({ port: 2222, auth: 'key' });
    await change(vault, { sftp: { host: 'third.storage.invalid' } }).expect(
      200,
    );
    await remove(vault).expect(200);
  });

  it("checks a storage's fields against its kind", async () => {
    await add({ name: 'X', kind: 'sftp', s3 }).expect(400);
    await add({ name: 'X', kind: 'sftp' }).expect(400);
    await add({ name: 'X', kind: 'sftp', sftp, s3 }).expect(400);
    await add({ name: 'X', kind: 'ftp', sftp }).expect(400);
    await add({ name: ' ', kind: 'sftp', sftp }).expect(400);
    await add({
      name: 'X',
      kind: 'sftp',
      sftp: { ...sftp, path: '../etc' },
    }).expect(400);
    await add({
      name: 'X',
      kind: 'sftp',
      sftp: { ...sftp, user: 'u1\nx' },
    }).expect(400);
    await add({
      name: 'X',
      kind: 'sftp',
      sftp: { ...sftp, host: 'a b' },
    }).expect(400);
    await add({ name: 'X', kind: 'sftp', sftp: { ...sftp, extra: 1 } }).expect(
      400,
    );
    await add({
      name: 'X',
      kind: 'server_folder',
      serverFolder: { serverId, folder: '/' },
    }).expect(400);
    await change(box, { s3 }).expect(400);
    // Names are unique in a team.
    const taken = await add({ name: 'Box', kind: 'sftp', sftp }).expect(409);
    expect(taken.body.message).toMatch(/named Box/);
    await change(box, { name: 'Backups' }).expect(409);
  });

  it('keeps one default: the first storage, then the one asked for; never none', async () => {
    const defaults = async () =>
      (await list()).filter((s) => s.isDefault).map((s) => s.name);
    expect(await defaults()).toEqual(['Backups']);
    const refused = await change(backups, { isDefault: false }).expect(409);
    expect(refused.body.code).toBe('default');

    // A new default, when asked, moves it.
    const nas = (
      await add({ name: 'NAS', kind: 'sftp', sftp, isDefault: true }).expect(
        201,
      )
    ).body.id as string;
    expect(await defaults()).toEqual(['NAS']);
    await change(backups, { isDefault: true }).expect(200);
    expect(await defaults()).toEqual(['Backups']);
    // The database keeps one too.
    await expect(
      sql('UPDATE backup_storages SET is_default = true WHERE id = $1', [nas]),
    ).rejects.toThrow(/UQ_backup_storages_default/);
    await remove(nas).expect(200);
  });

  it('lets an instance pick a storage, or follow the default, and backs up to it', async () => {
    // A storage that isn't ready takes no backups.
    const picked = await pick(shop, box).expect(200);
    expect(picked.body.instance.backupStorageId).toBe(box);
    expect(picked.body.update).toBeNull();
    const untested = await backUp(shop).expect(409);
    expect(untested.body.message).toMatch(/test its connection first/);
    // Following the default again, it backs up to it.
    await pick(shop, null).expect(200);
    const queued = (await backUp(shop).expect(202)).body;
    expect(queued).toMatchObject({
      storageId: backups,
      storageName: 'Backups',
    });
    const [{ key }] = await sql('SELECT key FROM backups WHERE id = $1', [
      queued.id,
    ]);
    expect(key).toMatch(new RegExp(`^t093/${teamId}/${shop}/`));

    // Only the team's storages; developers can't pick.
    const other = (
      await request(ctx.http)
        .post(`/teams/${otherTeamId}/backup-storages`)
        .set('Cookie', owner)
        .send({ name: 'Theirs', kind: 'sftp', sftp })
        .expect(201)
    ).body.id;
    await pick(crm, other).expect(404);
    await request(ctx.http)
      .patch(team(`/instances/${crm}`))
      .set('Cookie', developer)
      .send({ backupStorageId: box })
      .expect(403);
    await request(ctx.http)
      .patch(team(`/instances/${crm}`))
      .set('Cookie', admin)
      .send({ backupStorageId: box })
      .expect(200);
    await pick(crm, 'not-a-uuid').expect(400);
  });

  it('refuses to remove a storage that instances pick, the default among others, or one holding backups without deleting them', async () => {
    const picked = await remove(box).expect(409);
    expect(picked.body).toMatchObject({
      code: 'picked',
      instances: [{ id: crm, name: 'crm' }],
    });
    await pick(crm, null).expect(200);

    // A backup on its way: wait for it.
    const busy = await remove(backups, { deleteBackups: true }).expect(409);
    expect(busy.body.code).toBe('busy');
    await sql(`UPDATE backups SET status = 'success'`);
    await sql(`UPDATE runs SET status = 'success' WHERE status = 'queued'`);

    const theDefault = await remove(backups, { deleteBackups: true }).expect(
      409,
    );
    expect(theDefault.body.code).toBe('default');
    await change(box, { isDefault: true }).expect(200);
    const holding = await remove(backups).expect(409);
    expect(holding.body).toMatchObject({ code: 'has_backups', backups: 1 });

    // With its backups, it goes, and they do too.
    expect(
      (await remove(backups, { deleteBackups: true }).expect(200)).body,
    ).toEqual({ runId: null });
    expect(await sql('SELECT id FROM backups')).toEqual([]);
    expect((await list()).map((s) => s.name)).toEqual(['Box']);
  });

  it('sets a server folder up on a ready server, one per server, and takes it down when removed', async () => {
    const folder = { serverId, folder: '/srv/zillsh-backups' };
    const added = (
      await add({
        name: 'Here',
        kind: 'server_folder',
        serverFolder: folder,
      }).expect(201)
    ).body;
    expect(added).toMatchObject({
      kind: 'server_folder',
      status: 'setting_up',
      isDefault: false,
      runId: expect.any(String),
      serverFolder: { ...folder, serverName: 'Box', path: null },
    });
    const job = await queue.getJob(added.runId);
    expect(job?.name).toBe('backup.folder');
    expect(job?.data).toEqual({
      storageId: added.id,
      runId: added.runId,
      state: 'present',
    });
    const [run] = await sql('SELECT playbook, status FROM runs WHERE id = $1', [
      added.runId,
    ]);
    expect(run).toEqual({ playbook: 'backup_folder', status: 'queued' });

    // One per server; a server that isn't ready, or another team's, takes none.
    await add({
      name: 'Again',
      kind: 'server_folder',
      serverFolder: folder,
    }).expect(409);
    const fresh = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Fresh', host: 'fresh.invalid', user: 'ubuntu' })
    ).body.id;
    await add({
      name: 'Fresh',
      kind: 'server_folder',
      serverFolder: { ...folder, serverId: fresh },
    }).expect(409);
    // Not before it's set up; and its server stays while it lives there.
    await pick(shop, added.id).expect(200);
    expect((await backUp(shop).expect(409)).body.message).toMatch(
      /being set up/,
    );
    await pick(shop, null).expect(200);
    // No run on its way, so the server's removal gets as far as the storage.
    await sql(`UPDATE runs SET status = 'success' WHERE status = 'queued'`);
    const server = await request(ctx.http)
      .delete(team(`/servers/${serverId}`))
      .set('Cookie', owner)
      .expect(409);
    expect(server.body.message).toMatch(/Remove the backup storage Here first/);

    // Set up, as the engine would leave it: removing it queues backup_folder absent.
    await sql(
      `UPDATE backup_storages SET status = 'ready', path = '/backups' WHERE id = $1`,
      [added.id],
    );
    const removal = (
      await remove(added.id, { deleteBackups: true }).expect(200)
    ).body;
    expect(removal.runId).toEqual(expect.any(String));
    expect((await queue.getJob(removal.runId))?.data).toEqual({
      storageId: added.id,
      runId: removal.runId,
      state: 'absent',
      deleteBackups: true,
    });
    const being = (
      await request(ctx.http)
        .get(team(`/backup-storages/${added.id}`))
        .set('Cookie', owner)
        .expect(200)
    ).body;
    expect(being).toMatchObject({ status: 'removing', runId: removal.runId });
    expect((await remove(added.id).expect(409)).body.code).toBe('busy');
    await pick(shop, added.id).expect(409);
  });

  it('answers a test of an SFTP storage it cannot reach with why, and records no host key', async () => {
    const tested = await request(ctx.http)
      .post(team(`/backup-storages/${box}/test`))
      .set('Cookie', owner)
      .expect(200);
    expect(tested.body).toMatchObject({
      ok: false,
      error: expect.any(String),
      storage: {
        id: box,
        status: 'untested',
        sftp: { hostKeyFingerprint: null },
      },
    });
    await request(ctx.http)
      .post(team(`/backup-storages/${box}/test`))
      .set('Cookie', developer)
      .expect(403);
  });

  it('no longer has the single storage endpoints', async () => {
    await request(ctx.http)
      .get(team('/backup-storage'))
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http)
      .put(team('/backup-storage'))
      .set('Cookie', owner)
      .send(s3)
      .expect(404);
  });
});
