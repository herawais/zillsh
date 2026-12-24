import { createHash } from 'node:crypto';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

const owner = {
  name: 'Ada Owner',
  email: 'Ada@Example.test',
  password: 'correct horse battery',
};

describe('accounts and sessions', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let db: DataSource;

  beforeAll(async () => {
    ctx = await createTestApp();
    db = ctx.dataSource;
    await resetDatabase(db);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('creates the first account once, on a fresh install', async () => {
    await request(ctx.http)
      .get('/setup')
      .expect(200, { needed: true, tokenValid: false });

    const res = await request(ctx.http)
      .post('/setup')
      .send({ ...owner, token: SETUP_TOKEN })
      .expect(201);
    expect(res.body).toMatchObject({
      name: 'Ada Owner',
      email: 'ada@example.test',
    });
    const cookie = res.headers['set-cookie'][0] as string;
    expect(cookie).toMatch(/^zill_session=[^;]+;.*HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Secure/i); // only when ZILL_PUBLIC_URL is https

    await request(ctx.http)
      .get('/setup')
      .expect(200, { needed: false, tokenValid: false });
    await request(ctx.http)
      .post('/setup')
      .send({ ...owner, email: 'second@example.test', token: SETUP_TOKEN })
      .expect(409);
  });

  it('logs in with the right password and gives one answer for every failure', async () => {
    const ok = await request(ctx.http)
      .post('/auth/login')
      .send({ email: 'ada@example.test', password: owner.password })
      .expect(200);
    expect(sessionCookie(ok)).toMatch(/^zill_session=/);

    const wrong = await request(ctx.http)
      .post('/auth/login')
      .send({ email: 'ada@example.test', password: 'not the password' })
      .expect(401);
    const unknown = await request(ctx.http)
      .post('/auth/login')
      .send({ email: 'nobody@example.test', password: 'not the password' })
      .expect(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('needs a session for /auth/me, and logout ends it', async () => {
    await request(ctx.http).get('/auth/me').expect(401);

    const login = await request(ctx.http)
      .post('/auth/login')
      .send({ email: owner.email, password: owner.password });
    const cookie = sessionCookie(login);

    const me = await request(ctx.http)
      .get('/auth/me')
      .set('Cookie', cookie)
      .expect(200);
    expect(me.body).toEqual({
      id: expect.any(String),
      name: 'Ada Owner',
      email: 'ada@example.test',
      teams: [],
    });

    await request(ctx.http)
      .post('/auth/logout')
      .set('Cookie', cookie)
      .expect(204);
    await request(ctx.http).get('/auth/me').set('Cookie', cookie).expect(401);
  });

  it('refuses an expired session', async () => {
    const login = await request(ctx.http)
      .post('/auth/login')
      .send({ email: owner.email, password: owner.password });
    const cookie = sessionCookie(login);
    const token = cookie.split('=')[1];
    const hash = createHash('sha256').update(token).digest('hex');

    await db.query(
      `UPDATE sessions SET expires_at = now() - interval '1 second' WHERE token_hash = $1`,
      [hash],
    );
    await request(ctx.http).get('/auth/me').set('Cookie', cookie).expect(401);
  });

  it('stores neither the password nor the session token', async () => {
    const login = await request(ctx.http)
      .post('/auth/login')
      .send({ email: owner.email, password: owner.password });
    const token = sessionCookie(login).split('=')[1];

    const [user] = await db.query(
      `SELECT password_hash FROM users WHERE email = 'ada@example.test'`,
    );
    expect(user.password_hash).toMatch(/^scrypt\$/);
    expect(user.password_hash).not.toContain(owner.password);

    const hashes: { token_hash: string }[] = await db.query(
      'SELECT token_hash FROM sessions',
    );
    expect(hashes.map((row) => row.token_hash)).not.toContain(token);
    expect(hashes.map((row) => row.token_hash)).toContain(
      createHash('sha256').update(token).digest('hex'),
    );
  });

  it('takes changes from its own pages only: another site gets 403, a sibling host included', async () => {
    const login = await request(ctx.http)
      .post('/auth/login')
      .send({ email: owner.email, password: owner.password });
    const cookie = sessionCookie(login);
    // A change that the browser says comes from another host.
    for (const site of ['same-site', 'cross-site']) {
      const res = await request(ctx.http)
        .post('/auth/logout')
        .set('Cookie', cookie)
        .set('Sec-Fetch-Site', site)
        .expect(403);
      expect(res.body.message).toBe('This request came from another site');
    }
    // Nothing happened: the session is still good, and reads pass from anywhere.
    await request(ctx.http)
      .get('/auth/me')
      .set('Cookie', cookie)
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(200);
    // The dashboard's own pages, an address typed by hand, and clients that
    // are no browser (no such header) all pass.
    for (const site of ['same-origin', 'none'])
      await request(ctx.http)
        .post('/auth/login')
        .set('Sec-Fetch-Site', site)
        .send({ email: owner.email, password: owner.password })
        .expect(200);
    await request(ctx.http)
      .post('/auth/logout')
      .set('Cookie', cookie)
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(204);
  });

  it("takes a change with an Origin only from the host it was sent to, or ZILL_PUBLIC_URL's", async () => {
    const creds = { email: owner.email, password: owner.password };
    const logIn = () => request(ctx.http).post('/auth/login').send(creds);
    const cookie = sessionCookie(await logIn());
    const logOut = () =>
      request(ctx.http).post('/auth/logout').set('Cookie', cookie);

    // The dashboard says which host the browser asked for. A page of another
    // host, and one that doesn't say where it is, change nothing.
    for (const origin of [
      'http://shop.example.test',
      'https://dash.example.test.evil.test',
      'null',
    ]) {
      const res = await logOut()
        .set('X-Forwarded-Host', 'dash.example.test')
        .set('Origin', origin)
        .expect(403);
      expect(res.body.message).toContain('came from another site');
    }
    // Called directly, the host is the API's own.
    await logOut()
      .set('Host', 'api.example.test:3001')
      .set('Origin', 'http://dash.example.test')
      .expect(403);
    // Nothing happened: the session is still good, and reads pass from anywhere.
    await request(ctx.http)
      .get('/auth/me')
      .set('Cookie', cookie)
      .set('Origin', 'http://shop.example.test')
      .expect(200);

    // The dashboard's own pages: by name or by IP address, on any port, and
    // with a proxy in front that ends TLS.
    for (const [host, origin] of [
      ['dash.example.test', 'https://dash.example.test'],
      ['dash.example.test', 'http://dash.example.test:8443'],
      ['203.0.113.5:3000', 'http://203.0.113.5:3000'],
      ['[2001:db8::5]:3000', 'http://[2001:db8::5]:3000'],
    ])
      await logIn()
        .set('X-Forwarded-Host', host)
        .set('Origin', origin)
        .expect(200);
    // Behind a proxy that changes Host, ZILL_PUBLIC_URL's host is the dashboard's.
    vi.stubEnv('ZILL_PUBLIC_URL', 'https://zillsh.acme.test');
    try {
      await logIn()
        .set('X-Forwarded-Host', '127.0.0.1:3000')
        .set('Origin', 'https://zillsh.acme.test')
        .expect(200);
    } finally {
      vi.unstubAllEnvs();
    }
    // Called directly, from a page of the API's own host; and with no Origin.
    await logIn()
      .set('Host', 'api.example.test:3001')
      .set('Origin', 'http://api.example.test:3001')
      .expect(200);
    await logOut().expect(204);
  });

  it('throttles an email after 10 failed logins in 15 minutes', async () => {
    const attempt = () =>
      request(ctx.http)
        .post('/auth/login')
        .send({ email: 'target@example.test', password: 'guess-guess-guess' });
    for (let i = 0; i < 10; i++) await attempt().expect(401);
    await attempt().expect(429);
  });

  it('rejects unknown fields, short passwords and non-JSON bodies', async () => {
    await request(ctx.http)
      .post('/auth/login')
      .send({ email: owner.email, password: owner.password, admin: true })
      .expect(400);
    await request(ctx.http)
      .post('/setup')
      .send({ ...owner, password: '9chars!!!' })
      .expect(400);
    await request(ctx.http)
      .post('/auth/login')
      .type('form')
      .send(`email=${owner.email}&password=${owner.password}`)
      .expect(415);
  });

  it('keeps /health public', async () => {
    await request(ctx.http).get('/health').expect(200);
  });
});
