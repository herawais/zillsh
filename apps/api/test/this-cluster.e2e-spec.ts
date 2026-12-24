import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// "This cluster" (T-132): the ZILL_CLUSTER_* variables are set in development,
// whether the cluster service runs or not, and nothing here calls Kubernetes:
// workers are off, so the queued check stays queued.
// src/engine/processors/cluster-check.spec.ts runs it.
const password = 'a long enough password';

async function setup() {
  const ctx = await createTestApp();
  await resetDatabase(ctx.dataSource);
  const owner = sessionCookie(
    await request(ctx.http).post('/setup').send({
      name: 'Owner',
      email: 'owner@example.test',
      password,
      token: SETUP_TOKEN,
    }),
  );
  const team = async (name: string) =>
    (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name })
        .expect(201)
    ).body.id as string;
  return { ctx, owner, team };
}

describe('this cluster', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let developer: string;
  let outsider: string;
  let ops: string;
  let other: string;
  let clusterId: string;

  const get = (path: string, cookie = owner) =>
    request(ctx.http).get(`/teams/${ops}${path}`).set('Cookie', cookie);
  const post = (path: string, body: object = {}, cookie = owner) =>
    request(ctx.http)
      .post(`/teams/${ops}${path}`)
      .set('Cookie', cookie)
      .send(body);
  const status = async (team: string) =>
    (
      await request(ctx.http)
        .get(`/teams/${team}/this-cluster`)
        .set('Cookie', owner)
        .expect(200)
    ).body as object;
  const sql = (query: string, params: unknown[] = []) =>
    ctx.dataSource.query(query, params) as Promise<Record<string, unknown>[]>;
  const endRuns = (as: string) =>
    sql('UPDATE runs SET status = $2 WHERE server_id = $1', [clusterId, as]);

  beforeAll(async () => {
    const made = await setup();
    ({ ctx, owner } = made);
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await queue.obliterate({ force: true });
    ops = await made.team('Ops');
    other = await made.team('Other');
    const join = async (teamId: string, email: string) => {
      const { token } = (
        await request(ctx.http)
          .post(`/teams/${teamId}/invites`)
          .set('Cookie', owner)
          .send({ role: 'developer' })
      ).body;
      return sessionCookie(
        await request(ctx.http)
          .post(`/invites/${token}/accept`)
          .send({ name: email, email, password }),
      );
    };
    developer = await join(ops, 'dev@example.test');
    outsider = await join(
      await made.team('Elsewhere'),
      'outsider@example.test',
    );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('is offered to the team, and only its managers may add it', async () => {
    expect(await status(ops)).toEqual({ available: true });
    await get('/this-cluster', outsider).expect(404);
    await post('/this-cluster', { name: 'K' }, outsider).expect(404);
    await post('/this-cluster', { name: 'K' }, developer).expect(403);
  });

  it("is the first account's to add: a later one gets 403 in a team of its own, and is never offered it", async () => {
    const own = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', outsider)
        .send({ name: 'Mine' })
    ).body.id as string;
    const mine = await request(ctx.http)
      .get(`/teams/${own}/this-cluster`)
      .set('Cookie', outsider)
      .expect(200);
    expect(mine.body).toEqual({ available: false });
    const refused = await request(ctx.http)
      .post(`/teams/${own}/this-cluster`)
      .set('Cookie', outsider)
      .send({ name: 'K' })
      .expect(403);
    expect(refused.body.message).toBe(
      'Only the account that set Zillsh up can add the cluster Zillsh runs in',
    );
    expect(await sql(`SELECT 1 FROM servers WHERE kind = 'cluster'`)).toEqual(
      [],
    );
  });

  it('is added as a server without an address or a key, its check queued with ids only', async () => {
    const { body } = await post('/this-cluster', { name: ' Our cluster ' });
    expect(body).toMatchObject({
      name: 'Our cluster',
      kind: 'cluster',
      host: null,
      port: null,
      user: null,
      publicKey: null,
      hostKeyFingerprint: null,
      thisServer: false,
      status: 'bootstrapping',
      latestRun: { playbook: 'cluster_check', status: 'queued' },
    });
    clusterId = body.id;
    const job = await queue.getJob(body.latestRun.id);
    expect(job?.name).toBe('cluster.check');
    expect(job?.data).toEqual({
      serverId: clusterId,
      runId: body.latestRun.id,
    });
    expect((await get('/servers').expect(200)).body).toMatchObject([
      { id: clusterId, kind: 'cluster', host: null },
    ]);
    const [row] = await sql(
      'SELECT message FROM activities WHERE server_id = $1',
      [clusterId],
    );
    expect(row.message).toBe('Check of cluster Our cluster queued');
  });

  it('belongs to one team at a time', async () => {
    expect(await status(ops)).toEqual({ available: false });
    expect(await status(other)).toEqual({ available: true, taken: true });
    const again = await post('/this-cluster', { name: 'K' }).expect(409);
    expect(again.body.message).toBe('Your team already uses this cluster');
    const taken = await request(ctx.http)
      .post(`/teams/${other}/this-cluster`)
      .set('Cookie', owner)
      .send({ name: 'K' })
      .expect(409);
    expect(taken.body.message).toBe('Another team already uses this cluster');
    // Whatever the code does, the database holds one, and an SSH server whole.
    await expect(
      sql(
        `INSERT INTO servers (team_id, name, kind) VALUES ($1, 'K', 'cluster')`,
        [other],
      ),
    ).rejects.toThrow('UQ_servers_cluster');
    await expect(
      sql(`INSERT INTO servers (team_id, name) VALUES ($1, 'S')`, [other]),
    ).rejects.toThrow('CHK_servers_kind');
  });

  it('is checked again as a server is bootstrapped again', async () => {
    const path = `/servers/${clusterId}/bootstrap`;
    await post(path).expect(409); // the first is queued still
    await endRuns('failed');
    await sql(`UPDATE servers SET status = 'failed' WHERE id = $1`, [
      clusterId,
    ]);
    expect((await get('/overview').expect(200)).body.attention).toMatchObject([
      { kind: 'server.failed', details: 'Check of cluster Our cluster failed' },
    ]);
    const { body } = await post(path).expect(202);
    expect(body).toMatchObject({ playbook: 'cluster_check', status: 'queued' });
    expect((await queue.getJob(body.id))?.name).toBe('cluster.check');
    await endRuns('success');
    await sql(`UPDATE servers SET status = 'ready' WHERE id = $1`, [clusterId]);
  });

  it('refuses what needs a server reached over SSH, and says why', async () => {
    const scan = await post(`/servers/${clusterId}/host-key/scan`).expect(409);
    expect(scan.body.message).toBe(
      'Host keys need a server Zillsh reaches over SSH, and Our cluster is a cluster',
    );
    const edit = (body: object) =>
      request(ctx.http)
        .patch(`/teams/${ops}/servers/${clusterId}`)
        .set('Cookie', owner)
        .send(body);
    expect((await edit({ host: 'a.test' }).expect(400)).body.message).toBe(
      'A cluster has no address, SSH port or SSH user. Only its name can change.',
    );
    expect((await edit({ name: 'K8s' }).expect(200)).body).toMatchObject({
      name: 'K8s',
      status: 'ready',
    });
    const folder = await post('/backup-storages', {
      kind: 'server_folder',
      name: 'Folder',
      serverFolder: { serverId: clusterId, folder: '/srv/backups' },
    }).expect(409);
    expect(folder.body.message).toMatch(/^Backup folders need a server/);
  });

  it('takes instances, with a volume and no ports, and says what they support', async () => {
    const instance = (body: object) =>
      post('/instances', {
        serverId: clusterId,
        name: 'shop',
        odooVersion: '17.0',
        domain: 'shop.zill.test',
        ...body,
      });
    for (const volumeGb of [0, 1001, 1.5, '10'])
      await instance({ volumeGb }).expect(400);
    const created = await instance({}).expect(201);
    const { id } = created.body.instance as { id: string };
    expect(created.body.instance).toMatchObject({
      volumeGb: 10,
      supports: {
        backups: true,
        copies: true,
        keepOnRemoval: false,
        domains: true,
        renewCertificates: false,
        logs: true,
        mail: false,
        shell: true,
        metrics: true,
        sizes: true,
        loginLinks: false,
      },
      metricsAvailable: true,
      loginLinks: { available: false, code: null },
    });
    expect(created.body.instance.loginLinks.reason).toMatch(
      /^Login links need a server/,
    );
    expect(
      await sql('SELECT http_port, gevent_port FROM instances WHERE id = $1', [
        id,
      ]),
    ).toEqual([{ http_port: null, gevent_port: null }]);
    // A second one shares no port with it.
    const other = await instance({
      name: 'shop-2',
      domain: 'shop-2.zill.test',
      volumeGb: 1000,
    }).expect(201);
    expect(other.body.instance.volumeGb).toBe(1000);
    await endRuns('success');
    await sql('DELETE FROM instances WHERE server_id = $1', [clusterId]);
  });

  it('backs up, restores and copies in it, and builds its backups’ zips there', async () => {
    const instance = async (id: string, name: string, more = '') => {
      await sql(
        `INSERT INTO instances (id, team_id, server_id, name, odoo_version, hostname, volume_gb, status, production, created_at, current_update_id)
         VALUES ($1, $2, $3, $4::text, '17.0', $4::text || '.zill.test', 10, 'running', false, now() - interval '3 days', gen_random_uuid())`,
        [id, ops, clusterId, name],
      );
      if (more) await sql(`UPDATE instances SET ${more} WHERE id = $1`, [id]);
      return id;
    };
    const shop = await instance('c1u5t3r7', 'shop', 'production = true');
    const copy = await instance('c0p1e5ab', 'copy');
    const none = await post(`/instances/${shop}/backups`).expect(409);
    expect(none.body.message).toBe('Add a backup storage to the team first');
    // Due for a backup, as one on a server.
    const overview = await get('/overview').expect(200);
    expect(overview.body.attention).toMatchObject([
      { kind: 'backup.overdue', instanceId: shop },
    ]);
    const [{ id: storageId }] = await sql(
      `INSERT INTO backup_storages (team_id, name, kind, status, is_default, endpoint, region, bucket, prefix, access_key, secret_key)
       VALUES ($1, 'S3', 's3', 'ready', true, 'http://s3', 'r', 'b', '', 'k', 'v1.x') RETURNING id`,
      [ops],
    );
    const picked = await request(ctx.http)
      .patch(`/teams/${ops}/instances/${shop}`)
      .set('Cookie', owner)
      .send({ backupStorageId: storageId })
      .expect(200);
    expect(picked.body.instance.backupStorageId).toBe(storageId);
    await post(`/instances/${shop}/backups`).expect(202);

    const [[backup]] = (await sql(
      `UPDATE backups SET status = 'success', database_bytes = 1, filestore_bytes = 1 RETURNING id`,
    )) as unknown as { id: string }[][];
    await endRuns('success');
    const restored = await post(`/backups/${backup.id}/restore`, {
      instanceId: copy,
      confirm: 'copy.zill.test',
    }).expect(202);
    expect((await queue.getJob(restored.body.runId))?.name).toBe(
      'instance.restore',
    );
    await endRuns('success');
    await post(`/instances/${copy}/copy`, { fromInstanceId: shop }).expect(202);
    await endRuns('success');

    // A new instance from it, in the cluster.
    const created = await post('/instances', {
      serverId: clusterId,
      name: 'again',
      domain: 'again.zill.test',
      backupId: backup.id,
    }).expect(201);
    expect(
      await sql(
        'SELECT database, backup_id FROM updates WHERE instance_id = $1',
        [created.body.instance.id],
      ),
    ).toEqual([{ database: 'restore', backup_id: backup.id }]);
    await endRuns('success');

    // Once its instance is gone, the zip is still built where it was made.
    await sql('DELETE FROM instances WHERE id = $1', [shop]);
    const zip = await post(`/backups/${backup.id}/export`).expect(202);
    expect(
      await sql('SELECT server_id, playbook FROM runs WHERE id = $1', [
        zip.body.runId,
      ]),
    ).toEqual([{ server_id: clusterId, playbook: 'backup_export' }]);
    await endRuns('failed');
    // In a team without a server, also one of another origin.
    await sql('UPDATE backups SET run_id = NULL, export_run_id = NULL');
    const other = await post(`/backups/${backup.id}/export`).expect(202);
    expect(
      await sql('SELECT server_id FROM runs WHERE id = $1', [other.body.runId]),
    ).toEqual([{ server_id: clusterId }]);
    await endRuns('failed');

    const removal = await request(ctx.http)
      .delete(`/teams/${ops}/instances/${copy}`)
      .set('Cookie', owner)
      .send({ finalBackup: true })
      .expect(202);
    expect(removal.body.backupId).toEqual(expect.any(String));
    await endRuns('failed');
    await sql('DELETE FROM instances WHERE server_id = $1', [clusterId]);
    await sql('DELETE FROM backups');
    await sql('DELETE FROM backup_storages');
  });

  it('with an instance in it: refuses what needs a server, and no removal', async () => {
    const id = 'c1u5t3r7';
    await sql(
      `INSERT INTO instances (id, team_id, server_id, name, odoo_version, hostname, volume_gb, status, production, created_at)
       VALUES ($1, $2, $3, 'shop', '17.0', 'shop.zill.test', 10, 'running', false, now() - interval '3 days')`,
      [id, ops, clusterId],
    );
    for (const body of [{ keepDatabase: true }, { keepFilestore: true }]) {
      const kept = await request(ctx.http)
        .delete(`/teams/${ops}/instances/${id}`)
        .set('Cookie', owner)
        .send(body)
        .expect(409);
      expect(kept.body.message).toBe(
        "K8s is a cluster, which can't keep the database or the filestore of a removed instance: take a final backup instead",
      );
    }
    // A restore or a copy gave it a database of a new name.
    await sql(`UPDATE instances SET database_name = $2 WHERE id = $1`, [
      id,
      `zill_${id}_1f0c2a9b`,
    ]);
    expect((await get(`/instances/${id}`).expect(200)).body.database).toBe(
      `zill_${id}_1f0c2a9b`,
    );
    const database = await get(`/instances/${id}/database`).expect(200);
    expect(database.body).toMatchObject({
      name: `zill_${id}_1f0c2a9b`,
      role: `zill_${id}`,
      host: 'postgres-rw',
      connectCommand: `kubectl -n zillsh-instances exec -it service/postgres-rw -- psql zill_${id}_1f0c2a9b`,
    });
    // A journal's cursor is none of its log's.
    const cursor =
      's=01a4cf9efcf54d1fa0dd934aec725335;i=ffb;b=25ce429ca4984731800bc7fab3b074db;m=5b57a69a1;t=6627711493f85;x=b00f1ca42bc21dd5';
    const log = await get(
      `/instances/${id}/log?before=${encodeURIComponent(cursor)}`,
    ).expect(400);
    expect(log.body.message).toBe(
      "before is not a cursor of this instance's log",
    );
    const mail = await get(`/instances/${id}/mail`).expect(409);
    expect(mail.body.message).toMatch(/^Caught messages need a server/);
    // Without metrics-server: supported, and not there now.
    await sql(`UPDATE servers SET facts = '{"metrics": false}' WHERE id = $1`, [
      clusterId,
    ]);
    expect((await get(`/instances/${id}`).expect(200)).body).toMatchObject({
      supports: { metrics: true },
      metricsAvailable: false,
    });
    const users = await get(`/instances/${id}/odoo-users`).expect(409);
    expect(users.body.message).toMatch(/^Login links need a server/);
    const remove = () =>
      request(ctx.http)
        .delete(`/teams/${ops}/servers/${clusterId}`)
        .set('Cookie', owner);
    expect((await remove().expect(409)).body.message).toBe(
      'Remove the instances on this server first',
    );
    await sql('DELETE FROM instances WHERE id = $1', [id]);
    await remove().expect(204);
    expect(await status(other)).toEqual({ available: true });
  });
});

describe('this cluster, not set up', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is never offered, and adding it says what to turn on', async () => {
    for (const name of Object.keys(process.env))
      if (name.startsWith('ZILL_CLUSTER_')) vi.stubEnv(name, '');
    const { ctx, owner, team } = await setup();
    try {
      const path = `/teams/${await team('Ops')}/this-cluster`;
      const offered = await request(ctx.http).get(path).set('Cookie', owner);
      expect(offered.body).toEqual({ available: false });
      const refused = await request(ctx.http)
        .post(path)
        .set('Cookie', owner)
        .send({ name: 'K' })
        .expect(404);
      expect(refused.body.message).toMatch(/instances\.enabled/);
    } finally {
      await ctx.app.close();
    }
  });
});
