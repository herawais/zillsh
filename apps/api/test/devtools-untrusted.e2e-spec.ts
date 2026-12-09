import request from 'supertest';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// An instance whose server has no trusted host key yet: the devtools refuse with 409
// and a reason, never a 500. Needs no test server: nothing is reached over SSH.
const password = 'a long enough password';

describe('devtools on a server without a trusted host key', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: string;
  let teamId: string;
  let instanceId: string;

  const team = (path: string) => `/teams/${teamId}${path}`;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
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
    // A server just added: its host key is not confirmed yet.
    const serverId = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'box.example.test', user: 'ubuntu' })
        .expect(201)
    ).body.id;
    const projectId = (
      await request(ctx.http)
        .post(team('/projects'))
        .set('Cookie', owner)
        .send({
          name: 'Addons',
          gitUrl: 'git@example.test:acme/addons.git',
          odooVersion: '17.0',
          serverId,
        })
        .expect(201)
    ).body.id;
    await request(ctx.http)
      .post(team(`/projects/${projectId}/branches/main/builds`))
      .set('Cookie', owner)
      .expect(202);
    [{ id: instanceId }] = await ctx.dataSource.query(
      'SELECT id FROM instances',
    );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('the log, the mail and the shell answer 409 with the reason', async () => {
    for (const call of [
      request(ctx.http).get(team(`/instances/${instanceId}/log`)),
      request(ctx.http).get(team(`/instances/${instanceId}/mail`)),
      request(ctx.http)
        .post(team(`/instances/${instanceId}/shell`))
        .send({}),
    ]) {
      const res = await call.set('Cookie', owner).expect(409);
      expect(res.body.message).toBe(
        "This instance's server has no trusted host key yet",
      );
    }
  });
});
