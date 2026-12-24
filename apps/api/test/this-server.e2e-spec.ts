import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { loadConfig } from '../src/config/config.js';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { SshTools, fingerprint } from '../src/engine/ssh/ssh-tools.js';
import { SecretBox } from '../src/modules/secrets/secret-box.js';
import { prepareThisServer } from '../src/modules/servers/this-server-key.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// "This server": the machine Zillsh runs on, prepared by the installer with
// `node dist/cli.js this-server-key`, then added by one team at a time.
// Workers are off in tests (test-env.ts), so the queued bootstrap stays queued.
const password = 'a long enough password';
// Any real host key line will do; the installer reads this machine's own.
const hostKeyLine = readFileSync(
  process.env.ZILL_TESTSERVER_HOST_KEY as string,
  'utf8',
).trim();
const hostKey = hostKeyLine.split(' ').slice(0, 2).join(' ');
const apiDir = join(import.meta.dirname, '..');

type KeyRow = {
  ssh_user: string;
  port: number;
  private_key: string;
  public_key: string;
  host_key: string;
};

describe('this server', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let developer: string;
  let outsider: string;
  let ops: string;
  let other: string;
  let serverId: string;
  const box = new SecretBox(loadConfig().secretKey);
  // Every response body, and every private key the command made, to check at the end.
  const bodies: string[] = [];
  const privateKeys = new Set<string>();

  const command = (...args: string[]) =>
    spawnSync(process.execPath, ['dist/cli.js', 'this-server-key', ...args], {
      cwd: apiDir,
      env: process.env,
      encoding: 'utf8',
    });
  const keyRows = async (): Promise<KeyRow[]> => {
    const rows: KeyRow[] = await ctx.dataSource.query(
      'SELECT * FROM this_server_key',
    );
    for (const row of rows) {
      privateKeys.add(row.private_key);
      privateKeys.add(box.decrypt(row.private_key));
    }
    return rows;
  };
  const prepare = () => {
    const result = command('--user', 'root', '--host-key', hostKeyLine);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    return result.stdout;
  };

  const seen = <T extends { text: string }>(res: T) => {
    bodies.push(res.text);
    return res;
  };
  const status = async (team: string, cookie = owner) =>
    seen(
      await request(ctx.http)
        .get(`/teams/${team}/this-server`)
        .set('Cookie', cookie),
    );
  const add = async (team: string, cookie = owner, name = 'Zillsh host') =>
    seen(
      await request(ctx.http)
        .post(`/teams/${team}/this-server`)
        .set('Cookie', cookie)
        .send({ name }),
    );

  beforeAll(async () => {
    // Builds dist/ as `pnpm build` does, so the command runs as the installer runs it.
    execFileSync(
      join(apiDir, 'node_modules/.bin/tsc'),
      ['-p', 'tsconfig.build.json'],
      { cwd: apiDir },
    );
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
    const team = async (name: string) =>
      (
        await request(ctx.http)
          .post('/teams')
          .set('Cookie', owner)
          .send({ name })
      ).body.id as string;
    ops = await team('Ops');
    other = await team('Other');
    const joinTeam = async (teamId: string, email: string) => {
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
    developer = await joinTeam(ops, 'dev@example.test');
    const elsewhere = await team('Elsewhere');
    outsider = await joinTeam(elsewhere, 'outsider@example.test');
  }, 120_000);

  afterAll(async () => {
    await ctx.app.close();
  });

  it('is unavailable until the installer prepares it: available false, and adding it is 404', async () => {
    expect((await status(ops)).body).toEqual({ available: false });
    await add(ops).then((res) => expect(res.status).toBe(404));
  });

  it('the command prints one public-key line and stores the private key only encrypted; a second run replaces it', async () => {
    const first = prepare();
    expect(first).toMatch(/^ssh-ed25519 [A-Za-z0-9+/]+={0,2} zill\n$/);
    const [row] = await keyRows();
    expect(row).toMatchObject({
      ssh_user: 'root',
      port: 22,
      public_key: first.trim(),
      host_key: hostKey, // without the comment
    });
    expect(row.private_key).toMatch(/^v1\.[^.]+\.[^.]+\.[^.]+$/); // SecretBox's output
    expect(row.private_key).not.toContain('PRIVATE KEY');
    expect(box.decrypt(row.private_key)).toContain(
      '-----BEGIN OPENSSH PRIVATE KEY-----',
    );
    expect(first).not.toContain('PRIVATE KEY');

    const second = prepare();
    expect(second).not.toBe(first);
    const rows = await keyRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].public_key).toBe(second.trim());
    expect(rows[0].private_key).not.toBe(row.private_key);

    // Bad input is refused, with the reason alone.
    const refused = command('--user', 'root', '--host-key', 'not a key');
    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe('');
    expect(refused.stderr).toBe('Invalid host key\n');
  });

  it('a team adds it: a server with the trusted host key, its bootstrap queued', async () => {
    expect((await status(ops)).body).toEqual({ available: true });
    const res = await add(ops);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: 'Zillsh host',
      host: 'host.docker.internal',
      port: 22,
      user: 'root',
      status: 'bootstrapping',
      thisServer: true,
      hostKeyFingerprint: fingerprint(hostKey),
      latestRun: { playbook: 'server_bootstrap', status: 'queued' },
    });
    serverId = res.body.id;
    const [row] = await keyRows();
    expect(res.body.publicKey).toBe(row.public_key);

    const job = await queue.getJob(res.body.latestRun.id);
    expect(job?.name).toBe('server.bootstrap');
    expect(job?.data).toEqual({ serverId, runId: res.body.latestRun.id });

    // A normal server, holding a copy of the key, still encrypted.
    const [server]: { private_key: string; this_server: boolean }[] =
      await ctx.dataSource.query(
        'SELECT private_key, this_server FROM servers WHERE id = $1',
        [serverId],
      );
    expect(server).toEqual({ private_key: row.private_key, this_server: true });
    const list = seen(
      await request(ctx.http)
        .get(`/teams/${ops}/servers`)
        .set('Cookie', owner)
        .expect(200),
    );
    expect(list.body).toMatchObject([{ id: serverId }]);
    // Nothing more to add for this team.
    expect((await status(ops)).body).toEqual({ available: false });
  });

  it('a second team gets 409, and taken is true for it, without naming the team', async () => {
    const taken = await status(other);
    expect(taken.body).toEqual({ available: true, taken: true });
    const res = await add(other);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Another team already manages this server');
    expect(res.text).not.toContain('Ops');
    await add(ops).then((again) => expect(again.status).toBe(409));
  });

  it('developers get 403', async () => {
    expect((await add(ops, developer)).status).toBe(403);
  });

  it("another team's id gets 404", async () => {
    expect((await status(ops, outsider)).status).toBe(404);
    expect((await add(ops, outsider)).status).toBe(404);
  });

  it('a later run of the command gives the added server the new key', async () => {
    const replaced = prepare();
    const [row] = await keyRows();
    const server = seen(
      await request(ctx.http)
        .get(`/teams/${ops}/servers/${serverId}`)
        .set('Cookie', owner)
        .expect(200),
    );
    expect(server.body.publicKey).toBe(replaced.trim());
    const [stored]: { private_key: string }[] = await ctx.dataSource.query(
      'SELECT private_key FROM servers WHERE id = $1',
      [serverId],
    );
    expect(stored.private_key).toBe(row.private_key);
  });

  it('after deleting it, another team can add it', async () => {
    // The queued bootstrap would hold the delete back; no worker runs it here.
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'failed' WHERE server_id = $1`,
      [serverId],
    );
    seen(
      await request(ctx.http)
        .delete(`/teams/${ops}/servers/${serverId}`)
        .set('Cookie', owner)
        .expect(204),
    );
    expect((await status(other)).body).toEqual({ available: true });
    expect((await status(ops)).body).toEqual({ available: true });
    // Only the first account adds the machine Zillsh runs on, and no other
    // is offered it.
    const own = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', outsider)
        .send({ name: 'Mine' })
    ).body.id as string;
    expect((await status(own, outsider)).body).toEqual({ available: false });
    const refused = await add(own, outsider);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe(
      'Only the account that set Zillsh up can add the server Zillsh runs on',
    );
    expect(
      await ctx.dataSource.query('SELECT 1 FROM servers WHERE this_server'),
    ).toHaveLength(0);
    const res = await add(other, owner, 'Shared host');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'bootstrapping' });
    expect((await status(ops)).body).toEqual({ available: true, taken: true });
  });

  it('turning it off removes the row: unavailable again', async () => {
    const result = command('--remove');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(await keyRows()).toEqual([]);
    expect((await status(ops)).body).toEqual({ available: false });
    expect((await add(ops)).status).toBe(404);
  });

  it('the private key appears in no response', () => {
    expect(bodies.length).toBeGreaterThan(15);
    expect(privateKeys.size).toBeGreaterThanOrEqual(6); // three keys, encrypted and plain
    const responses = bodies.join('\n');
    for (const secret of privateKeys) {
      expect(responses).not.toContain(secret);
      // Nor any line of a plaintext key, the base64 body included.
      for (const line of secret.split('\n').filter((l) => l.length > 20))
        expect(responses).not.toContain(line);
    }
    expect(responses).not.toContain('PRIVATE KEY');
  });
});

describe('this server in a native install', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is added with the host ZILL_THIS_SERVER_HOST names', async () => {
    vi.stubEnv('ZILL_THIS_SERVER_HOST', '127.0.0.1');
    const ctx = await createTestApp();
    try {
      await resetDatabase(ctx.dataSource);
      await prepareThisServer(
        ctx.dataSource,
        new SecretBox(loadConfig().secretKey),
        new SshTools(),
        { user: 'root', port: 22, hostKey: hostKeyLine },
      );
      const owner = sessionCookie(
        await request(ctx.http).post('/setup').send({
          name: 'Owner',
          email: 'owner@example.test',
          password,
          token: SETUP_TOKEN,
        }),
      );
      const team = (
        await request(ctx.http)
          .post('/teams')
          .set('Cookie', owner)
          .send({ name: 'Ops' })
      ).body.id as string;
      const res = await request(ctx.http)
        .post(`/teams/${team}/this-server`)
        .set('Cookie', owner)
        .send({ name: 'Zillsh host' })
        .expect(201);
      expect(res.body).toMatchObject({
        host: '127.0.0.1',
        port: 22,
        user: 'root',
        thisServer: true,
        status: 'bootstrapping',
      });
    } finally {
      await ctx.app.close();
    }
  });
});

describe('this server on Kubernetes', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is never offered, and adding it is refused, even with a key row', async () => {
    vi.stubEnv('ZILL_MODE', 'kubernetes');
    const ctx = await createTestApp();
    try {
      await resetDatabase(ctx.dataSource);
      await prepareThisServer(
        ctx.dataSource,
        new SecretBox(loadConfig().secretKey),
        new SshTools(),
        { user: 'root', port: 22, hostKey: hostKeyLine },
      );
      const owner = sessionCookie(
        await request(ctx.http).post('/setup').send({
          name: 'Owner',
          email: 'owner@example.test',
          password,
          token: SETUP_TOKEN,
        }),
      );
      const team = (
        await request(ctx.http)
          .post('/teams')
          .set('Cookie', owner)
          .send({ name: 'Ops' })
      ).body.id as string;
      const path = `/teams/${team}/this-server`;
      const offered = await request(ctx.http)
        .get(path)
        .set('Cookie', owner)
        .expect(200);
      expect(offered.body).toEqual({ available: false });
      const refused = await request(ctx.http)
        .post(path)
        .set('Cookie', owner)
        .send({ name: 'Zillsh host' })
        .expect(409);
      expect(refused.body.message).toMatch(/^Zillsh runs on Kubernetes/);
      expect(await ctx.dataSource.query('SELECT id FROM servers')).toEqual([]);
    } finally {
      await ctx.app.close();
    }
  });
});
