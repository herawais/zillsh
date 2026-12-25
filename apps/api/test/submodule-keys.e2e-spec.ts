import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { SecretBox } from '../src/modules/secrets/secret-box.js';
import { chosenKeys } from '../src/modules/submodule-keys/chosen-keys.js';
import {
  createTestApp,
  defaultStorage,
  resetDatabase,
  sessionCookie,
} from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// T-147 (decision 0018). Workers are off in tests: updates stay queued.
const password = 'a long enough password';
const SHARED = 'git@github.com:acme/shared.git';
const COMMIT = 'c'.repeat(40);

interface Key {
  id: string;
  url: string;
  publicKey: string;
  instances: { id: string; name: string }[];
}
interface Repository {
  id: string;
  submoduleKeyIds: string[];
}

describe('submodule keys', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: string;
  let admin: string;
  let developer: string;
  let outsider: string;
  let teamId: string;
  let otherTeamId: string;
  let serverId: string;
  let shop: string;

  const keysOf = (team = teamId) => `/teams/${team}/submodule-keys`;
  const sql = (query: string, params: unknown[] = []) =>
    ctx.dataSource.query(query, params) as Promise<Record<string, unknown>[]>;
  const list = async () =>
    (await request(ctx.http).get(keysOf()).set('Cookie', owner).expect(200))
      .body as Key[];
  const add = (body: object, cookie = owner, team = teamId) =>
    request(ctx.http).post(keysOf(team)).set('Cookie', cookie).send(body);
  const added = async (url: string, cookie = owner, team = teamId) =>
    (await add({ url }, cookie, team).expect(201)).body as Key;
  const remove = (id: string, body?: object, cookie = owner) =>
    request(ctx.http)
      .delete(`${keysOf()}/${id}`)
      .set('Cookie', cookie)
      .send(body);
  const attach = (instanceId: string, body: object, cookie = owner) =>
    request(ctx.http)
      .post(`/teams/${teamId}/instances/${instanceId}/repositories`)
      .set('Cookie', cookie)
      .send(body);
  const change = (repositoryId: string, body: object, cookie = owner) =>
    request(ctx.http)
      .patch(`/teams/${teamId}/instances/${shop}/repositories/${repositoryId}`)
      .set('Cookie', cookie)
      .send(body);
  const repositories = async (instanceId: string) =>
    (
      await request(ctx.http)
        .get(`/teams/${teamId}/instances/${instanceId}/repositories`)
        .set('Cookie', owner)
        .expect(200)
    ).body as Repository[];

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    await ctx.app
      .get<Queue>(getQueueToken(ENGINE_QUEUE))
      .obliterate({ force: true });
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
    const join = async (team: string, role: string, email: string) => {
      const { token } = (
        await request(ctx.http)
          .post(`/teams/${team}/invites`)
          .set('Cookie', owner)
          .send({ role })
      ).body;
      return sessionCookie(
        await request(ctx.http)
          .post(`/invites/${token}/accept`)
          .send({ name: email, email, password }),
      );
    };
    admin = await join(teamId, 'admin', 'admin@example.test');
    developer = await join(teamId, 'developer', 'dev@example.test');
    outsider = await join(otherTeamId, 'owner', 'outsider@example.test');
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
    serverId = (
      await request(ctx.http)
        .post(`/teams/${teamId}/servers`)
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
    await sql(`UPDATE servers SET status = 'ready' WHERE id = $1`, [serverId]);
    shop = (
      await request(ctx.http)
        .post(`/teams/${teamId}/instances`)
        .set('Cookie', owner)
        .send({ name: 'shop', serverId, odooVersion: '17.0' })
        .expect(201)
    ).body.instance.id;
  });

  afterAll(() => ctx.app.close());

  beforeEach(async () => {
    await sql('DELETE FROM repositories');
    await sql('DELETE FROM submodule_keys');
    await sql('DELETE FROM activities');
  });

  it('is for the team’s owners and admins, the list included', async () => {
    const key = await added(SHARED, admin);
    for (const [cookie, status] of [
      [developer, 403],
      [outsider, 404],
    ] as const) {
      await request(ctx.http)
        .get(keysOf())
        .set('Cookie', cookie)
        .expect(status);
      await add({ url: 'git@h.co:a/b' }, cookie).expect(status);
      await remove(key.id, { confirm: true }, cookie).expect(status);
    }
    await request(ctx.http).get(keysOf()).expect(401);
    // Another team's key, by its id in a team of one's own.
    await request(ctx.http)
      .delete(`${keysOf(otherTeamId)}/${key.id}`)
      .set('Cookie', outsider)
      .expect(404);
    expect((await list()).map(({ id }) => id)).toEqual([key.id]);
  });

  it('makes an ed25519 key, encrypted, whose private part is in no answer', async () => {
    const res = await add({ url: SHARED }).expect(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      url: SHARED,
      name: 'acme/shared',
      publicKey: expect.stringMatching(/^ssh-ed25519 /),
      instances: [],
      createdAt: expect.any(String),
    });
    expect(await list()).toEqual([res.body]);
    const [row] = await sql('SELECT private_key FROM submodule_keys');
    const stored = row.private_key as string;
    expect(stored).not.toContain('PRIVATE KEY');
    expect(ctx.app.get(SecretBox).decrypt(stored)).toContain(
      'OPENSSH PRIVATE KEY',
    );
    expect(await sql('SELECT kind, message FROM activities')).toEqual([
      {
        kind: 'submodule_key.added',
        message: 'Submodule key for acme/shared added',
      },
    ]);
  });

  it('takes SSH URLs only, one per repository however it is written', async () => {
    for (const url of [
      'https://github.com/acme/shared.git',
      '../shared.git',
      'github.com:acme/shared.git',
      '-oProxyCommand=x@h:a',
      'git@github.com:acme/{{ x }}.git',
      'git@github.com:acme/a b.git',
      `git@github.com:${'a'.repeat(300)}`,
    ])
      await add({ url }).expect(400);
    await add({}).expect(400);
    await added(SHARED);
    for (const url of [
      SHARED,
      'git@github.com:acme/shared',
      'ssh://git@GitHub.com:22/acme/shared.git',
    ]) {
      const res = await add({ url }).expect(409);
      expect(res.body.message).toBe(
        'The team already has a key for acme/shared',
      );
    }
    await added('git@github.com:acme/shared-extra.git');
    await added('ssh://git@github.com:2222/acme/shared.git');
    // Each team has its own.
    await added(SHARED, outsider, otherTeamId);
    expect(await list()).toHaveLength(3);
    expect(
      await sql(`SELECT 1 FROM activities WHERE team_id = $1`, [teamId]),
    ).toHaveLength(3);
  });

  it('is chosen by a repository, when attached and later, by owners and admins', async () => {
    const one = await added(SHARED);
    const two = await added('git@github.com:acme/two.git');
    const theirs = await added(SHARED, outsider, otherTeamId);
    const url = 'git@github.com:acme/addons.git';

    const plain = (await attach(shop, { url }).expect(201)).body as Repository;
    expect(plain.submoduleKeyIds).toEqual([]);
    const chosen = (
      await attach(
        shop,
        { url, submoduleKeyIds: [one.id, one.id] },
        admin,
      ).expect(201)
    ).body as Repository;
    expect(chosen.submoduleKeyIds).toEqual([one.id]);

    // Another team's key is as one that isn't there, and nothing changes.
    await attach(shop, { url, submoduleKeyIds: [theirs.id] }).expect(404);
    await change(chosen.id, { submoduleKeyIds: [one.id, theirs.id] }).expect(
      404,
    );
    await change(chosen.id, { submoduleKeyIds: ['x'] }).expect(400);
    await change(chosen.id, { submoduleKeyIds: [] }, developer).expect(403);
    expect((await repositories(shop)).map((r) => r.submoduleKeyIds)).toEqual([
      [],
      [one.id],
    ]);

    const changed = await change(chosen.id, {
      submoduleKeyIds: [two.id, one.id],
    }).expect(200);
    expect(changed.body).toMatchObject({
      update: null,
      repository: { submoduleKeyIds: [two.id, one.id] },
    });
    // Another change leaves the choice.
    await change(chosen.id, { updateOnPush: false }, admin).expect(200);
    expect((await repositories(shop))[1].submoduleKeyIds).toEqual([
      two.id,
      one.id,
    ]);

    // What a run gets: each repository its own choice, never another team's.
    const keys = await chosenKeys(
      ctx.dataSource.manager,
      ctx.app.get(SecretBox),
      teamId,
      [
        { id: plain.id, submoduleKeyIds: [] },
        { id: chosen.id, submoduleKeyIds: [one.id, theirs.id] },
      ],
    );
    expect(keys.get(plain.id)).toEqual([]);
    expect(keys.get(chosen.id)).toEqual([
      { url: SHARED, deploy_key: expect.stringContaining('PRIVATE KEY') },
    ]);
  });

  it('is deleted, in use only when confirmed', async () => {
    const free = await added('git@github.com:acme/free.git');
    const key = await added(SHARED);
    const kept = await added('git@github.com:acme/kept.git');
    const { id } = (
      await attach(shop, {
        url: 'git@github.com:acme/addons.git',
        submoduleKeyIds: [key.id, kept.id],
      }).expect(201)
    ).body as Repository;
    expect((await list()).find((k) => k.id === key.id)?.instances).toEqual([
      { id: shop, name: 'shop' },
    ]);

    await remove(free.id).expect(204);
    await remove(free.id).expect(404);
    for (const body of [undefined, {}, { confirm: false }]) {
      const refused = await remove(key.id, body).expect(409);
      expect(refused.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'Repositories of shop use this key',
        code: 'in_use',
        instances: [{ id: shop, name: 'shop' }],
      });
    }
    await remove(key.id, { confirm: true }, admin).expect(204);
    expect((await list()).map((k) => k.id)).toEqual([kept.id]);
    expect(await repositories(shop)).toMatchObject([
      { id, submoduleKeyIds: [kept.id] },
    ]);
    expect(
      (
        await sql(
          `SELECT message FROM activities WHERE kind = 'submodule_key.deleted' ORDER BY id`,
        )
      ).map(({ message }) => message),
    ).toEqual([
      'Submodule key for acme/free deleted',
      'Submodule key for acme/shared deleted',
    ]);
  });

  it('stays chosen in a new instance from a backup, while the team has it', async () => {
    const key = await added(SHARED);
    const gone = await added('git@github.com:acme/gone.git');
    const { id } = (
      await attach(shop, {
        url: 'git@github.com:acme/addons.git',
        submoduleKeyIds: [gone.id, key.id],
      }).expect(201)
    ).body as Repository;
    // As if its last update deployed it.
    await sql(
      `UPDATE instances SET status = 'running', current_update_id =
         (SELECT id FROM updates WHERE instance_id = $1 LIMIT 1) WHERE id = $1`,
      [shop],
    );
    await sql(`UPDATE runs SET status = 'success'`);
    await sql(`UPDATE updates SET repositories = $1::jsonb`, [
      JSON.stringify([
        {
          id,
          name: 'acme/addons',
          branch: 'main',
          commit: COMMIT,
          commitMessage: null,
        },
      ]),
    ]);
    await defaultStorage(ctx.dataSource, teamId);
    const { id: backupId } = (
      await request(ctx.http)
        .post(`/teams/${teamId}/instances/${shop}/backups`)
        .set('Cookie', owner)
        .expect(202)
    ).body as { id: string };
    await sql(`UPDATE backups SET status = 'success'`);
    await sql(`UPDATE runs SET status = 'success'`);
    const [backup] = await sql('SELECT repositories FROM backups');
    expect(backup.repositories).toMatchObject([
      { id, submoduleKeyIds: [gone.id, key.id] },
    ]);
    expect(JSON.stringify(backup)).not.toContain('PRIVATE KEY');

    // The choice is the backup's: one made since doesn't count.
    await change(id, { submoduleKeyIds: [] }).expect(200);
    await remove(gone.id).expect(204);
    const created = (
      await request(ctx.http)
        .post(`/teams/${teamId}/instances`)
        .set('Cookie', admin)
        .send({ name: 'again', serverId, backupId })
        .expect(201)
    ).body as { instance: { id: string } };
    expect(await repositories(created.instance.id)).toMatchObject([
      { target: COMMIT, submoduleKeyIds: [key.id] },
    ]);
  });
});
