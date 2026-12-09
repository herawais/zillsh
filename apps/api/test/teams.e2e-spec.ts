import { createHash } from 'node:crypto';
import request from 'supertest';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
const password = 'a long enough password';

describe('teams, roles and invites', () => {
  let ctx: Ctx;
  let owner: string; // cookies
  let developer: string;
  let admin: string;
  let outsider: string;
  let teamA: string;
  let ownerId: string;
  let developerId: string;
  let adminId: string;

  const invite = async (teamId: string, role: string, cookie = owner) =>
    (
      await request(ctx.http)
        .post(`/teams/${teamId}/invites`)
        .set('Cookie', cookie)
        .send({ role })
        .expect(201)
    ).body.token as string;

  const join = async (token: string, name: string, email: string) => {
    const res = await request(ctx.http)
      .post(`/invites/${token}/accept`)
      .send({ name, email, password })
      .expect(200);
    return sessionCookie(res);
  };

  const meId = async (cookie: string) =>
    (await request(ctx.http).get('/auth/me').set('Cookie', cookie)).body
      .id as string;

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
    teamA = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Team A' })
        .expect(201)
    ).body.id;
    developer = await join(
      await invite(teamA, 'developer'),
      'Dev',
      'dev@example.test',
    );
    admin = await join(
      await invite(teamA, 'admin'),
      'Admin',
      'admin@example.test',
    );
    const teamB = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Team B' })
    ).body.id;
    outsider = await join(
      await invite(teamB, 'developer'),
      'Outsider',
      'outsider@example.test',
    );
    [ownerId, developerId, adminId] = await Promise.all([
      meId(owner),
      meId(developer),
      meId(admin),
    ]);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('answers 404, never 403, to someone outside the team', async () => {
    const someone = '00000000-0000-4000-8000-000000000000';
    const routes: [string, string, object?][] = [
      ['patch', `/teams/${teamA}`, { name: 'x' }],
      ['delete', `/teams/${teamA}`],
      ['get', `/teams/${teamA}/members`],
      ['patch', `/teams/${teamA}/members/${ownerId}`, { role: 'developer' }],
      ['delete', `/teams/${teamA}/members/${ownerId}`],
      ['post', `/teams/${teamA}/invites`, { role: 'developer' }],
      ['get', `/teams/${teamA}/invites`],
      ['delete', `/teams/${teamA}/invites/${someone}`],
    ];
    for (const [method, path, body] of routes) {
      const req = (
        request(ctx.http) as unknown as Record<
          string,
          (p: string) => request.Test
        >
      )
        [method](path)
        .set('Cookie', outsider);
      await (body ? req.send(body) : req).expect(404);
    }
    await request(ctx.http)
      .get('/teams/not-a-uuid/members')
      .set('Cookie', outsider)
      .expect(404);
  });

  it('enforces roles: developers cannot manage, admins cannot touch owners', async () => {
    await request(ctx.http)
      .post(`/teams/${teamA}/invites`)
      .set('Cookie', developer)
      .send({ role: 'developer' })
      .expect(403);
    await request(ctx.http)
      .patch(`/teams/${teamA}/members/${adminId}`)
      .set('Cookie', developer)
      .send({ role: 'developer' })
      .expect(403);
    await request(ctx.http)
      .get(`/teams/${teamA}/members`)
      .set('Cookie', developer)
      .expect(200);

    await request(ctx.http)
      .patch(`/teams/${teamA}/members/${developerId}`)
      .set('Cookie', admin)
      .send({ role: 'owner' })
      .expect(403);
    await request(ctx.http)
      .patch(`/teams/${teamA}/members/${ownerId}`)
      .set('Cookie', admin)
      .send({ role: 'admin' })
      .expect(403);
    await request(ctx.http)
      .delete(`/teams/${teamA}/members/${ownerId}`)
      .set('Cookie', admin)
      .expect(403);
    await request(ctx.http)
      .post(`/teams/${teamA}/invites`)
      .set('Cookie', admin)
      .send({ role: 'owner' })
      .expect(403);
    await request(ctx.http)
      .patch(`/teams/${teamA}`)
      .set('Cookie', admin)
      .send({ name: 'Renamed' })
      .expect(403);
  });

  it('lets an invite link work once, and never after it expires', async () => {
    const token = await invite(teamA, 'developer');
    const preview = await request(ctx.http)
      .get(`/invites/${token}`)
      .expect(200);
    expect(preview.body).toMatchObject({
      teamName: 'Team A',
      role: 'developer',
    });
    await join(token, 'Once', 'once@example.test');
    await request(ctx.http).get(`/invites/${token}`).expect(404);
    await request(ctx.http)
      .post(`/invites/${token}/accept`)
      .send({ name: 'Twice', email: 'twice@example.test', password })
      .expect(404);

    const expired = await invite(teamA, 'developer');
    await ctx.dataSource.query(
      `UPDATE invites SET expires_at = now() - interval '1 second' WHERE token_hash = $1`,
      [createHash('sha256').update(expired).digest('hex')],
    );
    await request(ctx.http).get(`/invites/${expired}`).expect(404);

    const stored: { token_hash: string }[] = await ctx.dataSource.query(
      'SELECT token_hash FROM invites',
    );
    expect(stored.map((row) => row.token_hash)).not.toContain(token);
  });

  it('creates an account when accepting logged out, but never takes over an existing one', async () => {
    const token = await invite(teamA, 'developer');
    const res = await request(ctx.http)
      .post(`/invites/${token}/accept`)
      .send({ name: 'New Person', email: 'new@example.test', password })
      .expect(200);
    expect(res.body).toEqual({
      id: teamA,
      name: 'Team A',
      role: 'developer',
      baseDomain: null,
      tls: 'none',
      tlsEmail: null,
      webhookUrl: null,
    });
    const me = await request(ctx.http)
      .get('/auth/me')
      .set('Cookie', sessionCookie(res))
      .expect(200);
    expect(me.body.teams).toEqual([
      {
        id: teamA,
        name: 'Team A',
        role: 'developer',
        baseDomain: null,
        tls: 'none',
        tlsEmail: null,
        webhookUrl: null,
      },
    ]);

    // Someone tries to join with the owner's email and their own password.
    const attack = await invite(teamA, 'developer');
    const refused = await request(ctx.http)
      .post(`/invites/${attack}/accept`)
      .send({
        name: 'Mallory',
        email: 'OWNER@example.test',
        password: 'mallory-chosen-password',
      })
      .expect(409);
    expect(refused.headers['set-cookie']).toBeUndefined();
    await request(ctx.http)
      .post('/auth/login')
      .send({
        email: 'owner@example.test',
        password: 'mallory-chosen-password',
      })
      .expect(401);
    await request(ctx.http)
      .post('/auth/login')
      .send({ email: 'owner@example.test', password })
      .expect(200);

    // A logged-in member joining again is refused too.
    const again = await invite(teamA, 'developer');
    await request(ctx.http)
      .post(`/invites/${again}/accept`)
      .set('Cookie', developer)
      .send({})
      .expect(409);
  });

  it('always keeps one owner', async () => {
    await request(ctx.http)
      .patch(`/teams/${teamA}/members/${ownerId}`)
      .set('Cookie', owner)
      .send({ role: 'admin' })
      .expect(409);
    await request(ctx.http)
      .delete(`/teams/${teamA}/members/${ownerId}`)
      .set('Cookie', owner)
      .expect(409);

    await request(ctx.http)
      .patch(`/teams/${teamA}/members/${adminId}`)
      .set('Cookie', owner)
      .send({ role: 'owner' })
      .expect(204);
    await request(ctx.http)
      .delete(`/teams/${teamA}/members/${adminId}`)
      .set('Cookie', admin)
      .expect(204); // leaves
    const members = await request(ctx.http)
      .get(`/teams/${teamA}/members`)
      .set('Cookie', owner);
    expect(members.body.map((m: { userId: string }) => m.userId)).not.toContain(
      adminId,
    );
  });

  it('lists my teams and roles in /auth/me', async () => {
    const me = await request(ctx.http)
      .get('/auth/me')
      .set('Cookie', owner)
      .expect(200);
    expect(me.body.teams).toEqual([
      {
        id: teamA,
        name: 'Team A',
        role: 'owner',
        baseDomain: null,
        tls: 'none',
        tlsEmail: null,
        webhookUrl: null,
      },
      {
        id: expect.any(String),
        name: 'Team B',
        role: 'owner',
        baseDomain: null,
        tls: 'none',
        tlsEmail: null,
        webhookUrl: null,
      },
    ]);
  });
});
