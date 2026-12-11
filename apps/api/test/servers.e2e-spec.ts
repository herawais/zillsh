import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';
import { testServer } from './testserver.js';

// Needs the test server: docker compose -f compose.dev.yml up -d --wait testserver
// Workers are off in tests (test-env.ts), so queued jobs stay queued.
const password = 'a long enough password';
const testserverFingerprint = () =>
  execFileSync(
    'ssh-keygen',
    ['-lf', process.env.ZILL_TESTSERVER_HOST_KEY as string],
    {
      encoding: 'utf8',
    },
  ).split(' ')[1];

describe('servers, stored secrets and runs', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let developer: string;
  let outsider: string;
  let teamId: string;

  const servers = (path = '') => `/teams/${teamId}/servers${path}`;
  const addServer = async (host = 'testserver') =>
    (
      await request(ctx.http)
        .post(servers())
        .set('Cookie', owner)
        .send({ name: 'Test server', host, user: 'ubuntu' })
        .expect(201)
    ).body as { id: string; publicKey: string };
  const edit = (id: string, body: object, cookie = owner) =>
    request(ctx.http)
      .patch(servers(`/${id}`))
      .set('Cookie', cookie)
      .send(body);
  /** As a successful bootstrap leaves it: the test server's host key trusted, and ready. */
  const trust = (id: string) =>
    ctx.dataSource.query(
      `UPDATE servers SET host_key = $2, scanned_host_key = $2, status = 'ready' WHERE id = $1`,
      [id, testServer.hostKey],
    );
  const lastActivity = async (serverId: string) =>
    (
      await ctx.dataSource.query(
        'SELECT kind, message FROM activities WHERE server_id = $1 ORDER BY id DESC LIMIT 1',
        [serverId],
      )
    )[0] as { kind: string; message: string };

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
        .send({ name: 'Ops' })
    ).body.id;
    const join = async (team: string, email: string) => {
      const { token } = (
        await request(ctx.http)
          .post(`/teams/${team}/invites`)
          .set('Cookie', owner)
          .send({ role: 'developer' })
      ).body;
      return sessionCookie(
        await request(ctx.http)
          .post(`/invites/${token}/accept`)
          .send({ name: email, email, password }),
      );
    };
    developer = await join(teamId, 'dev@example.test');
    const otherTeam = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Other' })
    ).body.id;
    outsider = await join(otherTeam, 'outsider@example.test');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('returns a public key and keeps the private key encrypted and out of every response', async () => {
    const created = await addServer();
    expect(created.publicKey).toMatch(/^ssh-ed25519 \S+ zill$/);

    const responses = [
      JSON.stringify(created),
      (await request(ctx.http).get(servers()).set('Cookie', owner)).text,
      (
        await request(ctx.http)
          .get(servers(`/${created.id}`))
          .set('Cookie', owner)
      ).text,
    ];
    for (const body of responses)
      expect(body).not.toMatch(/PRIVATE KEY|privateKey|private_key/);

    const [row] = await ctx.dataSource.query(
      'SELECT private_key FROM servers WHERE id = $1',
      [created.id],
    );
    expect(row.private_key).toMatch(/^v1\./);
    expect(row.private_key).not.toContain('PRIVATE KEY');
  });

  it("reads the test server's host key fingerprint", async () => {
    const { id } = await addServer();
    const res = await request(ctx.http)
      .post(servers(`/${id}/host-key/scan`))
      .set('Cookie', owner)
      .expect(200);
    expect(res.body).toEqual({ fingerprint: testserverFingerprint() });
  });

  it('bootstraps only with the confirmed fingerprint, and queues a job holding ids only', async () => {
    const { id } = await addServer();
    await request(ctx.http)
      .post(servers(`/${id}/bootstrap`))
      .set('Cookie', owner)
      .send({})
      .expect(409); // not scanned
    await request(ctx.http)
      .post(servers(`/${id}/host-key/scan`))
      .set('Cookie', owner)
      .expect(200);
    await request(ctx.http)
      .post(servers(`/${id}/bootstrap`))
      .set('Cookie', owner)
      .send({
        fingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      })
      .expect(409);

    const run = await request(ctx.http)
      .post(servers(`/${id}/bootstrap`))
      .set('Cookie', owner)
      .send({ fingerprint: testserverFingerprint() })
      .expect(202);
    expect(run.body).toMatchObject({
      playbook: 'server_bootstrap',
      status: 'queued',
      log: '',
    });

    const job = await queue.getJob(run.body.id);
    expect(job?.name).toBe('server.bootstrap');
    expect(job?.data).toEqual({ serverId: id, runId: run.body.id });

    const server = await request(ctx.http)
      .get(servers(`/${id}`))
      .set('Cookie', owner)
      .expect(200);
    expect(server.body).toMatchObject({
      thisServer: false,
      status: 'bootstrapping',
      hostKeyFingerprint: testserverFingerprint(),
      latestRun: { id: run.body.id, status: 'queued' },
    });
    await request(ctx.http)
      .get(servers(`/${id}/runs/${run.body.id}`))
      .set('Cookie', owner)
      .expect(200);
    const runs = await request(ctx.http)
      .get(servers(`/${id}/runs`))
      .set('Cookie', owner)
      .expect(200);
    expect(runs.body).toHaveLength(1);

    // A second bootstrap, or a delete, while that run is queued.
    await request(ctx.http)
      .post(servers(`/${id}/bootstrap`))
      .set('Cookie', owner)
      .send({})
      .expect(409);
    await request(ctx.http)
      .delete(servers(`/${id}`))
      .set('Cookie', owner)
      .expect(409);
  });

  it('lets developers read but not change; outsiders get 404', async () => {
    const { id } = await addServer();
    await request(ctx.http).get(servers()).set('Cookie', developer).expect(200);
    await request(ctx.http)
      .get(servers(`/${id}`))
      .set('Cookie', developer)
      .expect(200);
    await request(ctx.http)
      .get(servers(`/${id}/runs`))
      .set('Cookie', developer)
      .expect(200);
    await request(ctx.http)
      .post(servers())
      .set('Cookie', developer)
      .send({ name: 'x', host: 'example.test', user: 'ubuntu' })
      .expect(403);
    await request(ctx.http)
      .post(servers(`/${id}/host-key/scan`))
      .set('Cookie', developer)
      .expect(403);
    await request(ctx.http)
      .post(servers(`/${id}/bootstrap`))
      .set('Cookie', developer)
      .send({})
      .expect(403);
    await request(ctx.http)
      .delete(servers(`/${id}`))
      .set('Cookie', developer)
      .expect(403);
    await edit(id, { name: 'Mine' }, developer).expect(403);

    await request(ctx.http).get(servers()).set('Cookie', outsider).expect(404);
    await edit(id, { name: 'Mine' }, outsider).expect(404);
    await request(ctx.http)
      .get(servers(`/${id}`))
      .set('Cookie', outsider)
      .expect(404);
  });

  it('renames a server and keeps its connection; a name is unique in the team', async () => {
    const { id } = await addServer();
    await trust(id);
    const res = await edit(id, { name: '  Web 1 ' }).expect(200);
    expect(res.body).toMatchObject({
      id,
      name: 'Web 1',
      host: 'testserver',
      port: 22,
      user: 'ubuntu',
      status: 'ready',
      hostKeyFingerprint: testserverFingerprint(),
    });
    expect(res.body).not.toHaveProperty('privateKey');
    expect(await lastActivity(id)).toEqual({
      kind: 'server.edited',
      message: 'Server Web 1 edited: name',
    });

    // Other servers of this team are named "Test server".
    const taken = await edit(id, { name: 'test SERVER' }).expect(409);
    expect(taken.body.message).toBe(
      'This team already has a server named test SERVER',
    );
    for (const body of [
      { name: '' },
      { name: '   ' },
      { host: '-oProxyCommand=id' },
      { host: "{{ lookup('pipe','id') }}" },
      { user: 'root; id' },
      { port: 0 },
      { hostKey: testServer.hostKey },
    ])
      await edit(id, body).expect(400);
    // Nothing changed, nothing recorded.
    await edit(id, { name: 'Web 1', port: 22 }).expect(200);
    expect((await lastActivity(id)).message).toBe('Server Web 1 edited: name');
  });

  it('forgets the host key of a changed connection: the server is new, and a bootstrap needs a confirmed fingerprint again', async () => {
    const { id } = await addServer('old.invalid');
    await trust(id);
    const res = await edit(id, { host: 'testserver', user: 'ubuntu' }).expect(
      200,
    );
    expect(res.body).toMatchObject({
      host: 'testserver',
      status: 'new',
      hostKeyFingerprint: null,
    });
    const [row] = await ctx.dataSource.query(
      'SELECT host_key, scanned_host_key FROM servers WHERE id = $1',
      [id],
    );
    expect(row).toEqual({ host_key: null, scanned_host_key: null });
    // The fields, never their values.
    expect(await lastActivity(id)).toEqual({
      kind: 'server.edited',
      message: 'Server Test server edited: host',
    });

    // The key trusted for old.invalid is the test server's own, and still isn't trusted for it.
    await request(ctx.http)
      .post(servers(`/${id}/bootstrap`))
      .set('Cookie', owner)
      .send({ fingerprint: testserverFingerprint() })
      .expect(409);
    await request(ctx.http)
      .post(servers(`/${id}/host-key/scan`))
      .set('Cookie', owner)
      .expect(200);
    await request(ctx.http)
      .post(servers(`/${id}/bootstrap`))
      .set('Cookie', owner)
      .send({
        fingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      })
      .expect(409);
    const run = await request(ctx.http)
      .post(servers(`/${id}/bootstrap`))
      .set('Cookie', owner)
      .send({ fingerprint: testserverFingerprint() })
      .expect(202);

    // No edit while a run is queued or running.
    for (const status of ['queued', 'running']) {
      await ctx.dataSource.query('UPDATE runs SET status = $2 WHERE id = $1', [
        run.body.id,
        status,
      ]);
      const busy = await edit(id, { name: 'Busy' }).expect(409);
      expect(busy.body.message).toBe('Wait for the current run to finish.');
    }

    // A new port or user starts over too.
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success' WHERE id = $1`,
      [run.body.id],
    );
    await trust(id);
    expect((await edit(id, { port: 2222 }).expect(200)).body).toMatchObject({
      port: 2222,
      status: 'new',
      hostKeyFingerprint: null,
    });
    await trust(id);
    expect((await edit(id, { user: 'deploy' }).expect(200)).body).toMatchObject(
      { user: 'deploy', status: 'new', hostKeyFingerprint: null },
    );
    expect((await lastActivity(id)).message).toBe(
      'Server Test server edited: SSH user',
    );
  });

  it('gives "This server" only its name', async () => {
    const { id } = await addServer();
    await trust(id);
    await ctx.dataSource.query(
      'UPDATE servers SET this_server = true WHERE id = $1',
      [id],
    );
    for (const body of [
      { host: 'elsewhere.example.test' },
      { name: 'Zillsh', port: 22 },
      { user: 'ubuntu' },
    ]) {
      const res = await edit(id, body).expect(400);
      expect(res.body.message).toBe(
        "This server's address, SSH port and SSH user come from Zillsh's installer. Only its name can change.",
      );
    }
    const res = await edit(id, { name: 'Zillsh' }).expect(200);
    expect(res.body).toMatchObject({
      name: 'Zillsh',
      thisServer: true,
      status: 'ready',
      hostKeyFingerprint: testserverFingerprint(),
    });
    await ctx.dataSource.query(
      'UPDATE servers SET this_server = false WHERE id = $1',
      [id],
    );
  });

  it('refuses hosts that could become options or templates', async () => {
    for (const host of [
      "{{ lookup('pipe','id') }}",
      'a b',
      '-oProxyCommand=id',
    ])
      await request(ctx.http)
        .post(servers())
        .set('Cookie', owner)
        .send({ name: 'Bad', host, user: 'ubuntu' })
        .expect(400);
    await request(ctx.http)
      .post(servers())
      .set('Cookie', owner)
      .send({ name: 'Bad', host: 'example.test', user: 'root; id' })
      .expect(400);
  });

  it('refuses to delete a team that still has servers, and deletes an idle server', async () => {
    await request(ctx.http)
      .delete(`/teams/${teamId}`)
      .set('Cookie', owner)
      .expect(409);

    const { id } = await addServer();
    await request(ctx.http)
      .delete(servers(`/${id}`))
      .set('Cookie', owner)
      .expect(204);
    await request(ctx.http)
      .get(servers(`/${id}`))
      .set('Cookie', owner)
      .expect(404);
  });

  it('explains a host whose key cannot be read', async () => {
    const { id } = await addServer('unreachable.invalid');
    const res = await request(ctx.http)
      .post(servers(`/${id}/host-key/scan`))
      .set('Cookie', owner)
      .expect(422);
    expect(res.body.message).toMatch(
      /^Could not read an Ed25519 host key from unreachable\.invalid/,
    );
  }, 20_000);
});
