import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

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

    await request(ctx.http).get(servers()).set('Cookie', outsider).expect(404);
    await request(ctx.http)
      .get(servers(`/${id}`))
      .set('Cookie', outsider)
      .expect(404);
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
