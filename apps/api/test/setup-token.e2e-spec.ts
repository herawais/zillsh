import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { loadConfig } from '../src/config/config.js';
import { createSetupToken } from '../src/modules/auth/setup-token.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

const owner = {
  name: 'Ada Owner',
  email: 'ada@example.test',
  password: 'correct horse battery',
};
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const expireTokens = (db: DataSource) =>
  db.query(`UPDATE setup_tokens SET expires_at = now() - interval '1 second'`);

describe('setup token', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let db: DataSource;

  const setup = (body: { token?: string; email?: string }) =>
    request(ctx.http)
      .post('/setup')
      .send({ ...owner, ...body });
  const status = async (token?: string) =>
    (
      await request(ctx.http)
        .get('/setup')
        .query(token === undefined ? {} : { token })
        .expect(200)
    ).body;
  const newToken = async () => (await createSetupToken(db)) as string;

  beforeAll(async () => {
    ctx = await createTestApp();
    db = ctx.dataSource;
  });

  beforeEach(async () => {
    await resetDatabase(db);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('refuses no token, a wrong, an expired and a used one, with one answer', async () => {
    const token = await newToken();
    const refused = [
      await setup({}).expect(403),
      await setup({ token: '' }).expect(403),
      await setup({ token: randomBytes(32).toString('base64url') }).expect(403),
      await setup({ token: `${SETUP_TOKEN}x` }).expect(403),
    ];
    await expireTokens(db);
    refused.push(await setup({ token }).expect(403));

    const once = await newToken();
    await setup({ token: once }).expect(201);
    await db.query('DELETE FROM users'); // as if no account existed yet
    refused.push(await setup({ token: once }).expect(403));

    expect(refused[0].body.message).toBe(
      'This setup link is invalid or has expired',
    );
    for (const res of refused) expect(res.body).toEqual(refused[0].body);
  });

  it('creates the first account with the right token, then answers 409', async () => {
    const token = await newToken();
    const res = await setup({ token }).expect(201);
    expect(res.body).toMatchObject({ name: owner.name, email: owner.email });
    expect(sessionCookie(res)).toMatch(/^zill_session=/);
    expect(await db.query('SELECT * FROM setup_tokens')).toEqual([]);

    await setup({ token, email: 'second@example.test' }).expect(409);
    await setup({ email: 'second@example.test' }).expect(409);
    expect(await createSetupToken(db)).toBeNull();
  });

  it('voids the first token when a second is created', async () => {
    const first = await newToken();
    const second = await newToken();
    expect(second).not.toBe(first);
    await setup({ token: first }).expect(403);
    await setup({ token: second }).expect(201);
  });

  it('stores the SHA-256 of the token, never the token, for 24 hours', async () => {
    const token = await newToken();
    expect(token).toMatch(/^[\w-]{43}$/); // 32 random bytes, base64url

    const rows: { token_hash: string; expires_at: Date; created_at: Date }[] =
      await db.query('SELECT * FROM setup_tokens');
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toBe(sha256(token));
    expect(JSON.stringify(rows)).not.toContain(token);
    const lifetime =
      rows[0].expires_at.getTime() - rows[0].created_at.getTime();
    expect(Math.abs(lifetime - 24 * 60 * 60_000)).toBeLessThan(60_000);
  });

  it('reports in GET /setup whether a token can create the first account', async () => {
    const token = await newToken();
    expect(await status()).toEqual({ needed: true, tokenValid: false });
    expect(await status('')).toEqual({ needed: true, tokenValid: false });
    expect(await status('wrong')).toEqual({ needed: true, tokenValid: false });
    expect(await status(token)).toEqual({ needed: true, tokenValid: true });
    // ZILL_SETUP_TOKEN, as in development
    expect(await status(SETUP_TOKEN)).toEqual({
      needed: true,
      tokenValid: true,
    });

    await expireTokens(db);
    expect(await status(token)).toEqual({ needed: true, tokenValid: false });

    await setup({ token: SETUP_TOKEN }).expect(201);
    expect(await status(SETUP_TOKEN)).toEqual({
      needed: false,
      tokenValid: false,
    });
  });

  describe('the setup-token command', () => {
    const apiDir = join(import.meta.dirname, '..');
    const run = () =>
      spawnSync(process.execPath, ['dist/cli.js', 'setup-token'], {
        cwd: apiDir,
        env: process.env,
        encoding: 'utf8',
      });

    // Builds dist/ as `pnpm build` does, so the test runs the command exactly
    // as the installer does: node dist/cli.js setup-token.
    beforeAll(() => {
      execFileSync(
        join(apiDir, 'node_modules/.bin/tsc'),
        ['-p', 'tsconfig.build.json'],
        { cwd: apiDir },
      );
    }, 120_000);

    it('prints one line, a link whose token creates the first account', async () => {
      const result = run();
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      const token = /token=([\w-]{43})\n$/.exec(result.stdout)?.[1];
      expect(result.stdout).toBe(
        `${loadConfig().publicUrl}/setup?token=${token}\n`,
      );
      await setup({ token }).expect(201);
    });

    it('exits 1 once an account exists, saying so on stderr only', async () => {
      await setup({ token: SETUP_TOKEN }).expect(201);
      const result = run();
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('Setup is already done\n');
    });
  });
});

describe('the session cookie follows ZILL_PUBLIC_URL, not NODE_ENV', () => {
  // A production install, as the installer makes one. ZILL_SETUP_TOKEN is
  // refused in production, so the account comes from a real token.
  const loginCookie = async (publicUrl: string) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ZILL_SETUP_TOKEN', undefined);
    vi.stubEnv('ZILL_PUBLIC_URL', publicUrl);
    const ctx = await createTestApp();
    try {
      await resetDatabase(ctx.dataSource);
      const token = await createSetupToken(ctx.dataSource);
      await request(ctx.http)
        .post('/setup')
        .send({ ...owner, token })
        .expect(201);
      const login = await request(ctx.http)
        .post('/auth/login')
        .send({ email: owner.email, password: owner.password })
        .expect(200);
      return (login.headers['set-cookie'] as unknown as string[])[0];
    } finally {
      await ctx.app.close();
    }
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('has no Secure flag over http, even in production', async () => {
    const cookie = await loginCookie('http://203.0.113.7:3000');
    expect(cookie).toMatch(/^zill_session=/);
    expect(cookie).not.toMatch(/;\s*Secure/i);
  });

  it('has the Secure flag over https', async () => {
    const cookie = await loginCookie('https://zill.example.test');
    expect(cookie).toMatch(/^zill_session=/);
    expect(cookie).toMatch(/;\s*Secure/i);
  });
});
