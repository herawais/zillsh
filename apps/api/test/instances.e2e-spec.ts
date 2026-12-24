import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { SecretBox } from '../src/modules/secrets/secret-box.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';
import { fixture } from './testserver.js';

// Workers are off in tests (test-env.ts), so queued jobs stay queued.
const password = 'a long enough password';
const sha = (c: string) => c.repeat(40);

interface Repo {
  id: string;
  webhookUrl: string;
  webhookSecret: string;
  deployKey: string;
  position: number | null;
}

describe('instances, repositories, updates and the push webhook', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let outsider: string;
  let teamId: string;
  let otherTeamId: string;
  let serverId: string;
  let otherServerId: string;
  // shop: production after a test below; staging: a plain instance with a database.
  let shop: { id: string; firstPassword: string; updateId: string };
  let staging: { id: string };
  let addons: Repo;
  let tools: Repo;

  const api = (path = '', team = teamId) => `/teams/${team}/instances${path}`;
  const count = async (table: string) =>
    (await ctx.dataSource.query(`SELECT count(*)::int AS n FROM ${table}`))[0]
      .n as number;
  const create = (body: object, cookie = owner) =>
    request(ctx.http)
      .post(api())
      .set('Cookie', cookie)
      .send({ serverId, odooVersion: '17.0', ...body });
  const attach = (instanceId: string, body: object, cookie = owner) =>
    request(ctx.http)
      .post(api(`/${instanceId}/repositories`))
      .set('Cookie', cookie)
      .send(body);
  /** What the engine leaves after a successful update: a database, each repository at a commit. */
  const deployed = async (instanceId: string, commit = sha('1')) => {
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success' WHERE id IN
         (SELECT run_id FROM updates WHERE instance_id = $1)`,
      [instanceId],
    );
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'running', current_update_id =
         (SELECT id FROM updates WHERE instance_id = $1 ORDER BY created_at DESC LIMIT 1)
       WHERE id = $1`,
      [instanceId],
    );
    await ctx.dataSource.query(
      `UPDATE repositories SET deployed_commit = $2, target = $2, deployed_at = now()
       WHERE instance_id = $1`,
      [instanceId, commit],
    );
  };
  const updatesOf = async (instanceId: string) =>
    (
      await request(ctx.http)
        .get(api(`/${instanceId}/updates`))
        .set('Cookie', owner)
        .expect(200)
    ).body as {
      id: string;
      runId: string;
      trigger: string;
      database: string;
      upgrade: unknown;
      status: string;
    }[];
  const webhook = (
    repository: Repo,
    body: object,
    headers: (raw: string) => Record<string, string>,
  ) => {
    const raw = JSON.stringify(body);
    return request(ctx.http)
      .post(`/webhooks/repositories/${repository.id}`)
      .set('Content-Type', 'application/json')
      .set(headers(raw))
      .send(raw);
  };
  const signed =
    (repository: Repo, event = 'push') =>
    (raw: string) => ({
      'X-GitHub-Event': event,
      'X-Hub-Signature-256': `sha256=${createHmac('sha256', repository.webhookSecret).update(raw).digest('hex')}`,
    });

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
    outsider = await join(otherTeamId, 'admin', 'outsider@example.test');
    const newServer = async (team: string) =>
      (
        await request(ctx.http)
          .post(`/teams/${team}/servers`)
          .set('Cookie', owner)
          .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
      ).body.id as string;
    serverId = await newServer(teamId);
    otherServerId = await newServer(otherTeamId);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('needs a ready server, and a base domain for an instance without a domain', async () => {
    let res = await create({ name: 'shop' }).expect(409);
    expect(res.body.message).toMatch(/not ready/);
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'ready' WHERE id IN ($1, $2)`,
      [serverId, otherServerId],
    );
    res = await create({ name: 'shop' }).expect(409);
    expect(res.body.message).toMatch(/base domain/);
    for (const team of [teamId, otherTeamId])
      await request(ctx.http)
        .patch(`/teams/${team}`)
        .set('Cookie', owner)
        .send({ baseDomain: 'zill.test' })
        .expect(200);
    expect(await count('instances')).toBe(0);
  });

  it('creates an instance: 201 with the admin password once, ids only in the job', async () => {
    const res = await create({
      name: 'shop',
      language: 'fr_BE',
      country: 'be',
      demo: true,
    }).expect(201);
    const { instance, update, adminPassword } = res.body;
    expect(adminPassword).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(instance).toMatchObject({
      name: 'shop',
      status: 'creating',
      production: false,
      edition: 'community',
      serverId,
      serverName: 'Box',
      odooVersion: '17.0',
      domain: null,
      hostname: 'shop.zill.test',
      url: 'http://shop.zill.test',
      language: 'fr_BE',
      country: 'BE',
      demo: true,
      pythonVersion: '3.10',
      database: `zill_${instance.id}`,
      memoryLimit: 2147483648,
      cpuPercent: null,
      lastBackup: null,
      firstRepository: null,
      currentUpdate: null,
      latestUpdate: { id: update.id, status: 'queued' },
    });
    expect(instance.id).toMatch(/^[a-z0-9]{8}$/);
    expect(update).toMatchObject({
      trigger: 'create',
      database: 'create',
      upgrade: 'none',
      status: 'queued',
      repositories: [],
    });
    shop = {
      id: instance.id,
      firstPassword: adminPassword,
      updateId: update.id,
    };

    const job = await queue.getJob(update.runId);
    expect(job?.name).toBe('instance.update');
    expect(job?.data).toEqual({ updateId: update.id, runId: update.runId });

    // Never shown again, never stored.
    for (const path of [
      api(),
      api(`/${shop.id}`),
      api(`/${shop.id}/updates`),
      api(`/${shop.id}/updates/${update.id}`),
    ]) {
      const shown = await request(ctx.http)
        .get(path)
        .set('Cookie', owner)
        .expect(200);
      expect(shown.text).not.toContain(adminPassword);
      expect(shown.text).not.toMatch(/adminPassword/);
    }
    const [stored] = await ctx.dataSource.query(
      `SELECT (SELECT row_to_json(i)::text FROM instances i WHERE id = $1) AS instance,
              (SELECT json_agg(u)::text FROM updates u) AS updates,
              (SELECT json_agg(r)::text FROM runs r) AS runs`,
      [shop.id],
    );
    expect(JSON.stringify(stored)).not.toContain(adminPassword);
    // Kept only encrypted on its update, until the run ends (the engine clears it).
    const [{ admin_password: kept }] = await ctx.dataSource.query(
      'SELECT admin_password FROM updates WHERE id = $1',
      [update.id],
    );
    expect(kept).toMatch(/^v1\./);
    expect(ctx.app.get(SecretBox).decrypt(kept)).toBe(adminPassword);
  });

  it('checks names, domains, versions and the server', async () => {
    for (const name of ['a', 'Shop', '1shop', 'shop-', 'x'.repeat(33)])
      await create({ name }).expect(400);
    await create({ name: 'shop' }).expect(409);
    for (const domain of [
      'localhost',
      'Shop..example.com',
      'shop.example.com/x',
    ])
      await create({ name: 'web', domain }).expect(400);
    // Another instance's host name, custom or default, is taken.
    await create({ name: 'web', domain: 'shop.zill.test' }).expect(409);
    await create({ name: 'web', odooVersion: '15.0' }).expect(400);
    await create({ name: 'web', language: 'english' }).expect(400);
    await create({ name: 'web', serverId: otherServerId }).expect(404);
    await create({ name: 'web', adminPassword: 'mine' }).expect(400);
    expect(await count('instances')).toBe(1);

    const custom = await create({
      name: 'web',
      domain: 'Shop.Example.com',
    }).expect(201);
    expect(custom.body.instance).toMatchObject({
      domain: 'shop.example.com',
      hostname: 'shop.example.com',
    });
    // The same name in another team is fine.
    await request(ctx.http)
      .post(api('', otherTeamId))
      .set('Cookie', outsider)
      .send({ name: 'web', serverId: otherServerId, odooVersion: '17.0' })
      .expect(201);
  });

  it('never gives two instances on one server the same port', async () => {
    await Promise.all(
      ['p1', 'p2', 'p3', 'p4', 'p5'].map((name) =>
        create({ name }).expect(201),
      ),
    );
    const rows: { http_port: number; gevent_port: number }[] =
      await ctx.dataSource.query(
        'SELECT http_port, gevent_port FROM instances WHERE server_id = $1',
        [serverId],
      );
    const ports = rows.flatMap((r) => [r.http_port, r.gevent_port]);
    expect(new Set(ports).size).toBe(ports.length);
    expect(Math.min(...rows.map((r) => r.http_port))).toBe(8100);
  });

  it('attaches repositories with their own key, webhook and secret, and queues nothing', async () => {
    const before = await count('updates');
    const res = await attach(shop.id, {
      url: 'git@testserver:/srv/git/sample_addons.git',
    }).expect(201);
    addons = res.body;
    expect(res.body).toMatchObject({
      instanceId: shop.id,
      kind: 'addons',
      position: 1,
      branch: 'main',
      name: 'srv/git/sample_addons',
      updateOnPush: true,
      deployedCommit: null,
      target: null,
      requirements: null,
    });
    expect(addons.deployKey).toMatch(/^ssh-ed25519 \S+ zill$/);
    expect(addons.webhookUrl).toBe(
      `${process.env.ZILL_PUBLIC_URL}/api/webhooks/repositories/${addons.id}`,
    );
    expect(addons.webhookSecret).toMatch(/^[0-9a-f]{64}$/);
    tools = (
      await attach(
        shop.id,
        { url: 'https://github.com/acme/tools.git', branch: 'dev' },
        admin,
      ).expect(201)
    ).body;
    expect(tools.position).toBe(2);
    expect(tools.deployKey).not.toBe(addons.deployKey);
    expect(await count('updates')).toBe(before);

    const [row] = await ctx.dataSource.query(
      'SELECT deploy_private_key, webhook_secret FROM repositories WHERE id = $1',
      [addons.id],
    );
    expect(row.deploy_private_key).toMatch(/^v1\./);
    expect(row.webhook_secret).toMatch(/^v1\./);
    expect(row.webhook_secret).not.toContain(addons.webhookSecret);

    for (const url of [
      'file:///etc/passwd',
      'http://example.test/x.git',
      '-oProxyCommand=x@h:p',
    ])
      await attach(shop.id, { url }).expect(400);
    await attach(shop.id, { url: 'git@h:x.git', branch: '-x' }).expect(400);
  });

  it('shows the webhook secret to owners and admins only, and never the private key', async () => {
    const list = async (cookie: string) =>
      (
        await request(ctx.http)
          .get(api(`/${shop.id}/repositories`))
          .set('Cookie', cookie)
          .expect(200)
      ).body as { id: string; webhookSecret: string | null }[];
    expect((await list(admin))[0].webhookSecret).toBe(addons.webhookSecret);
    const seen = await list(developer);
    expect(seen.map((r) => r.id)).toEqual([addons.id, tools.id]);
    expect(seen.every((r) => r.webhookSecret === null)).toBe(true);
    const text = JSON.stringify(await list(owner));
    expect(text).not.toMatch(/PRIVATE KEY|deployPrivateKey/);
  });

  it('keeps one Enterprise repository, on the Odoo version, after the Addons ones', async () => {
    await attach(shop.id, {
      url: 'git@github.com:odoo/enterprise.git',
      kind: 'enterprise',
      branch: 'main',
    }).expect(400);
    const enterprise = await attach(shop.id, {
      url: 'git@github.com:odoo/enterprise.git',
      kind: 'enterprise',
    }).expect(201);
    expect(enterprise.body).toMatchObject({
      kind: 'enterprise',
      branch: '17.0',
      position: null,
    });
    await attach(shop.id, {
      url: 'git@github.com:odoo/enterprise.git',
      kind: 'enterprise',
      branch: '17.0',
    }).expect(409);
    await request(ctx.http)
      .patch(api(`/${shop.id}/repositories/${enterprise.body.id}`))
      .set('Cookie', owner)
      .send({ branch: '18.0' })
      .expect(400);

    const later = await attach(shop.id, { url: 'git@h:later.git' }).expect(201);
    expect(later.body.position).toBe(3);
    const order = (
      await request(ctx.http)
        .get(api(`/${shop.id}/repositories`))
        .set('Cookie', owner)
    ).body.map((r: { id: string }) => r.id);
    expect(order).toEqual([
      addons.id,
      tools.id,
      later.body.id,
      enterprise.body.id,
    ]);
    const card = (
      await request(ctx.http)
        .get(api(`/${shop.id}`))
        .set('Cookie', owner)
    ).body;
    expect(card).toMatchObject({
      edition: 'enterprise',
      firstRepository: { branch: 'main', deployedAt: null },
    });

    // The Enterprise one cannot be reordered, and detaching the third closes the gap.
    await request(ctx.http)
      .put(api(`/${shop.id}/repositories/order`))
      .set('Cookie', owner)
      .send({ ids: [enterprise.body.id, addons.id, tools.id, later.body.id] })
      .expect(400);
    await request(ctx.http)
      .delete(api(`/${shop.id}/repositories/${later.body.id}`))
      .set('Cookie', owner)
      .expect(200);
    await request(ctx.http)
      .delete(api(`/${shop.id}/repositories/${enterprise.body.id}`))
      .set('Cookie', owner)
      .expect(200);
  });

  it('reorders the Addons repositories, refusing a missing, repeated or foreign id', async () => {
    const order = (ids: string[], cookie = owner) =>
      request(ctx.http)
        .put(api(`/${shop.id}/repositories/order`))
        .set('Cookie', cookie)
        .send({ ids });
    await order([addons.id]).expect(400);
    await order([addons.id, addons.id]).expect(400);
    const foreign = (
      await request(ctx.http).get(api('', otherTeamId)).set('Cookie', outsider)
    ).body[0];
    const theirs = (
      await request(ctx.http)
        .post(api(`/${foreign.id}/repositories`, otherTeamId))
        .set('Cookie', outsider)
        .send({ url: 'git@h:theirs.git' })
        .expect(201)
    ).body;
    await order([addons.id, tools.id, theirs.id]).expect(400);
    await order([addons.id, theirs.id]).expect(400);
    await order(['nonsense', tools.id]).expect(400);

    const res = await order([tools.id, addons.id]).expect(200);
    expect(res.body.repositories.map((r: Repo) => [r.id, r.position])).toEqual([
      [tools.id, 1],
      [addons.id, 2],
    ]);
    // No database yet, and its creation not started: the change waits for it.
    expect(res.body.update).toBeNull();
    await order([addons.id, tools.id]).expect(200);
  });

  it('gives 403 to developers on every change, and lets them see', async () => {
    const changes = [
      request(ctx.http)
        .post(api())
        .send({ name: 'dev', serverId, odooVersion: '17.0' }),
      request(ctx.http)
        .patch(api(`/${shop.id}`))
        .send({ production: false }),
      request(ctx.http).delete(api(`/${shop.id}`)),
      request(ctx.http)
        .post(api(`/${shop.id}/repositories`))
        .send({ url: 'git@h:x.git' }),
      request(ctx.http)
        .patch(api(`/${shop.id}/repositories/${addons.id}`))
        .send({ updateOnPush: false }),
      request(ctx.http)
        .put(api(`/${shop.id}/repositories/order`))
        .send({ ids: [addons.id, tools.id] }),
      request(ctx.http).delete(api(`/${shop.id}/repositories/${tools.id}`)),
      request(ctx.http)
        .post(api(`/${shop.id}/updates`))
        .send({}),
      request(ctx.http)
        .post(api(`/${shop.id}/copy`))
        .send({ fromInstanceId: shop.id }),
      request(ctx.http).post(`/teams/${teamId}/instances/${shop.id}/backups`),
    ];
    for (const change of changes)
      await change.set('Cookie', developer).expect(403);
    for (const path of [
      api(),
      api(`/${shop.id}`),
      api(`/${shop.id}/repositories`),
      api(`/${shop.id}/updates`),
    ])
      await request(ctx.http).get(path).set('Cookie', developer).expect(200);
  });

  it('gives no CPU for the first reading, rather than zero, and zero after a restart', async () => {
    for (const [minutesAgo, cpuSeconds] of [
      [30, 100],
      [20, 160],
      [10, 5],
    ])
      await ctx.dataSource.query(
        `INSERT INTO metrics (server_id, instance_id, at, memory_used, cpu_seconds)
         SELECT server_id, id, now() - make_interval(mins => $2), 1000, $3 FROM instances WHERE id = $1`,
        [shop.id, minutesAgo, cpuSeconds],
      );
    const { body } = await request(ctx.http)
      .get(api(`/${shop.id}/metrics`))
      .set('Cookie', owner)
      .expect(200);
    expect(body).toMatchObject([
      { memoryUsed: 1000, cpu: null },
      { cpu: expect.closeTo(0.1, 3) },
      { cpu: 0 },
    ]);
    await ctx.dataSource.query('DELETE FROM metrics WHERE instance_id = $1', [
      shop.id,
    ]);
  });

  it("answers 404 for another team's instance or repository", async () => {
    // The owner belongs to both teams: the path's team decides.
    for (const path of [
      api(`/${shop.id}`, otherTeamId),
      api(`/${shop.id}/repositories`, otherTeamId),
      api(`/${shop.id}/updates`, otherTeamId),
      api(`/${shop.id}/updates/${shop.updateId}`, otherTeamId),
      `/teams/${otherTeamId}/instances/${shop.id}/backups`,
      `/teams/${otherTeamId}/instances/${shop.id}/metrics`,
    ])
      await request(ctx.http).get(path).set('Cookie', owner).expect(404);
    await request(ctx.http)
      .patch(api(`/${shop.id}`, otherTeamId))
      .set('Cookie', owner)
      .send({ production: true })
      .expect(404);
    await request(ctx.http)
      .delete(api(`/${shop.id}`, otherTeamId))
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http)
      .post(api(`/${shop.id}/updates`, otherTeamId))
      .set('Cookie', owner)
      .send({})
      .expect(404);
    const theirs = (
      await request(ctx.http).get(api('', otherTeamId)).set('Cookie', owner)
    ).body[0];
    await request(ctx.http)
      .patch(api(`/${theirs.id}/repositories/${addons.id}`, otherTeamId))
      .set('Cookie', owner)
      .send({ branch: 'x' })
      .expect(404);
    await request(ctx.http)
      .delete(api(`/${theirs.id}/repositories/${addons.id}`, otherTeamId))
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http)
      .post(api(`/${theirs.id}/copy`, otherTeamId))
      .set('Cookie', owner)
      .send({ fromInstanceId: shop.id })
      .expect(404);
    // Not a member at all.
    await request(ctx.http).get(api()).set('Cookie', outsider).expect(404);
    await request(ctx.http)
      .get(api('/nonsense!'))
      .set('Cookie', owner)
      .expect(404);
  });

  it('refuses changes while the database is being created, then retries a failed creation with a new password', async () => {
    let res = await request(ctx.http)
      .post(api(`/${shop.id}/updates`))
      .set('Cookie', owner)
      .send({})
      .expect(409);
    expect(res.body.message).toMatch(/being created/);

    // The creation fails: the instance is failed, and Update now creates it again.
    const [first] = await updatesOf(shop.id);
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'failed' WHERE id = $1`,
      [first.runId],
    );
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'failed' WHERE id = $1`,
      [shop.id],
    );
    res = await request(ctx.http)
      .post(api(`/${shop.id}/updates`))
      .set('Cookie', admin)
      .send({ upgrade: 'all' })
      .expect(202);
    expect(res.body.adminPassword).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(res.body.adminPassword).not.toBe(shop.firstPassword);
    expect(res.body.update).toMatchObject({
      trigger: 'manual',
      database: 'create',
      upgrade: 'all',
    });
    const job = await queue.getJob(res.body.update.runId);
    expect(JSON.stringify(job?.data)).not.toContain(res.body.adminPassword);
    const [{ admin_password: kept }] = await ctx.dataSource.query(
      'SELECT admin_password FROM updates WHERE id = $1',
      [res.body.update.id],
    );
    expect(ctx.app.get(SecretBox).decrypt(kept)).toBe(res.body.adminPassword);

    await deployed(shop.id);
    const shown = (
      await request(ctx.http)
        .get(api(`/${shop.id}`))
        .set('Cookie', owner)
    ).body;
    expect(shown).toMatchObject({
      status: 'running',
      currentUpdate: { id: res.body.update.id, status: 'success' },
    });
  });

  it('Update now on a running instance: every repository to its head, no password', async () => {
    await request(ctx.http)
      .post(api(`/${shop.id}/updates`))
      .set('Cookie', owner)
      .send({ upgrade: ['bad-name'] })
      .expect(400);
    const res = await request(ctx.http)
      .post(api(`/${shop.id}/updates`))
      .set('Cookie', owner)
      .send({ upgrade: ['sale_custom', 'sale_custom'] })
      .expect(202);
    expect(res.body.adminPassword).toBeUndefined();
    expect(
      await ctx.dataSource.query(
        'SELECT admin_password FROM updates WHERE id = $1',
        [res.body.update.id],
      ),
    ).toEqual([{ admin_password: null }]);
    expect(res.body.update).toMatchObject({
      trigger: 'manual',
      database: 'keep',
      upgrade: ['sale_custom'],
    });
    const [row] = await ctx.dataSource.query(
      'SELECT to_heads FROM updates WHERE id = $1',
      [res.body.update.id],
    );
    expect(row.to_heads).toBe(true);

    // Deploying a newly attached repository is an Update now, recorded as `repository`.
    const extra = (
      await attach(shop.id, { url: 'git@h:extra.git' }).expect(201)
    ).body;
    const deploy = await request(ctx.http)
      .post(api(`/${shop.id}/updates`))
      .set('Cookie', owner)
      .send({})
      .expect(202);
    expect(deploy.body.update).toMatchObject({
      trigger: 'repository',
      upgrade: 'none',
    });
    await request(ctx.http)
      .delete(api(`/${shop.id}/repositories/${extra.id}`))
      .set('Cookie', owner)
      .expect(200);
    await deployed(shop.id);
  });

  it('restarts Odoo with its settings: 202, ids only in the job, and 409 with a code while anything runs', async () => {
    const restart = (cookie = admin, team = teamId) =>
      request(ctx.http)
        .post(api(`/${shop.id}/restart`, team))
        .set('Cookie', cookie);
    await restart(developer).expect(403);
    await restart(outsider).expect(404); // not a member of the team
    await restart(outsider, otherTeamId).expect(404); // another team's instance
    const activities = await count('activities');

    const res = await restart().expect(202);
    expect(Object.keys(res.body)).toEqual(['runId']);
    const job = await queue.getJob(res.body.runId);
    expect(job?.name).toBe('instance.restart');
    expect(job?.data).toEqual({ instanceId: shop.id, runId: res.body.runId });
    const [run] = await ctx.dataSource.query(
      `SELECT r.playbook, r.status, u.email, i.restart_run_id, i.status AS instance_status
       FROM runs r JOIN users u ON u.id = r.created_by JOIN instances i ON i.id = $2
       WHERE r.id = $1`,
      [res.body.runId, shop.id],
    );
    expect(run).toEqual({
      playbook: 'instance_configure',
      status: 'queued',
      email: 'admin@example.test',
      restart_run_id: res.body.runId,
      instance_status: 'running', // a restart leaves the status as it is
    });
    // The engine records the outcome; queueing records nothing.
    expect(await count('activities')).toBe(activities);

    // While it is queued: another restart, and a settings save, are busy.
    const busy = await restart().expect(409);
    expect(busy.body).toMatchObject({ statusCode: 409, code: 'busy' });
    const conf = (
      await request(ctx.http)
        .get(api(`/${shop.id}/settings/odoo-conf`))
        .set('Cookie', owner)
        .expect(200)
    ).body as { versionId: string | null };
    const save = await request(ctx.http)
      .put(api(`/${shop.id}/settings/odoo-conf`))
      .set('Cookie', owner)
      .send({ text: 'workers = 2\n', basedOn: conf.versionId })
      .expect(409);
    expect(save.body.code).toBe('busy');

    // Once it ran, a queued update keeps it busy too.
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success' WHERE id = $1`,
      [res.body.runId],
    );
    await request(ctx.http)
      .post(api(`/${shop.id}/updates`))
      .set('Cookie', owner)
      .send({})
      .expect(202);
    expect((await restart().expect(409)).body.code).toBe('busy');
    await deployed(shop.id);

    // No database yet: nothing to restart.
    const [{ current_update_id: current }] = await ctx.dataSource.query(
      'SELECT current_update_id FROM instances WHERE id = $1',
      [shop.id],
    );
    await ctx.dataSource.query(
      'UPDATE instances SET current_update_id = NULL WHERE id = $1',
      [shop.id],
    );
    expect((await restart(owner).expect(409)).body.code).toBe('no_database');
    await ctx.dataSource.query(
      'UPDATE instances SET current_update_id = $2 WHERE id = $1',
      [shop.id, current],
    );
    const again = await restart(owner).expect(202);
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success' WHERE id = $1`,
      [again.body.runId],
    );
  });

  it('refuses a bad webhook signature with 401 and creates nothing', async () => {
    const updates = await count('updates');
    const runs = await count('runs');
    const body = { ref: 'refs/heads/main', after: sha('d') };
    await webhook(addons, body, () => ({ 'X-GitHub-Event': 'push' })).expect(
      401,
    );
    await webhook(addons, body, () => ({
      'X-GitHub-Event': 'push',
      'X-Hub-Signature-256': `sha256=${'0'.repeat(64)}`,
    })).expect(401);
    // Signed with another repository's secret, or over another body.
    await webhook(addons, body, signed(tools)).expect(401);
    const otherBody = `sha256=${createHmac('sha256', addons.webhookSecret).update('{"other":1}').digest('hex')}`;
    await webhook(addons, body, () => ({
      'X-GitHub-Event': 'push',
      'X-Hub-Signature-256': otherBody,
    })).expect(401);
    for (const id of ['zzzzzzzz', 'not-an-id'])
      await request(ctx.http)
        .post(`/webhooks/repositories/${id}`)
        .send(body)
        .expect(401);
    expect(await count('updates')).toBe(updates);
    expect(await count('runs')).toBe(runs);
    const [repo] = await ctx.dataSource.query(
      'SELECT target FROM repositories WHERE id = $1',
      [addons.id],
    );
    expect(repo.target).toBe(sha('1'));
    // The project webhook route is gone.
    await request(ctx.http)
      .post(`/webhooks/git/${addons.id}`)
      .send(body)
      .expect(404);
  });

  it('answers a ping, and ignores another branch, a deletion and Update on push off', async () => {
    const updates = await count('updates');
    let res = await webhook(
      addons,
      { zen: 'Keep it simple' },
      signed(addons, 'ping'),
    ).expect(200);
    expect(res.body).toEqual({ updateId: null });
    res = await webhook(
      addons,
      { ref: 'refs/heads/other', after: sha('e') },
      signed(addons),
    ).expect(200);
    expect(res.body).toEqual({ updateId: null });
    await webhook(
      addons,
      { ref: 'refs/heads/main', after: '0'.repeat(40), deleted: true },
      signed(addons),
    ).expect(200);
    await request(ctx.http)
      .patch(api(`/${shop.id}/repositories/${tools.id}`))
      .set('Cookie', owner)
      .send({ updateOnPush: false })
      .expect(200);
    res = await webhook(
      tools,
      { ref: 'refs/heads/dev', after: sha('e') },
      signed(tools),
    ).expect(200);
    expect(res.body).toEqual({ updateId: null });
    expect(await count('updates')).toBe(updates);
  });

  it('a matching push queues one update moving only that repository, and later pushes join it', async () => {
    const before = await count('updates');
    const res = await webhook(
      addons,
      {
        ref: 'refs/heads/main',
        after: sha('a'),
        head_commit: { message: 'Add the sample module\n\nDetails' },
      },
      signed(addons),
    ).expect(200);
    expect(res.body.updateId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await count('updates')).toBe(before + 1);
    const [update] = await updatesOf(shop.id);
    expect(update).toMatchObject({
      id: res.body.updateId,
      trigger: 'push',
      database: 'keep',
      upgrade: 'none',
      status: 'queued',
    });
    const job = await queue.getJob(update.runId);
    expect(job?.name).toBe('instance.update');
    expect(job?.data).toEqual({ updateId: update.id, runId: update.runId });

    const targets = Object.fromEntries(
      (
        (await ctx.dataSource.query(
          `SELECT r.id, r.target, u.to_heads FROM repositories r, updates u
           WHERE r.instance_id = $1 AND u.id = $2`,
          [shop.id, update.id],
        )) as { id: string; target: string; to_heads: boolean }[]
      ).map((r) => [r.id, [r.target, r.to_heads]]),
    );
    expect(targets).toEqual({
      [addons.id]: [sha('a'), false],
      [tools.id]: [sha('1'), false],
    });

    // A newer push while it waits moves the same update.
    const again = await webhook(
      addons,
      { ref: 'refs/heads/main', after: sha('b') },
      signed(addons),
    ).expect(200);
    expect(again.body.updateId).toBe(update.id);
    expect(await count('updates')).toBe(before + 1);
    const [repo] = await ctx.dataSource.query(
      'SELECT target FROM repositories WHERE id = $1',
      [addons.id],
    );
    expect(repo.target).toBe(sha('b'));
    await deployed(shop.id);
  });

  it('lets only owners switch Production, which queues an update', async () => {
    await request(ctx.http)
      .patch(api(`/${shop.id}`))
      .set('Cookie', admin)
      .send({ production: true })
      .expect(403);
    const res = await request(ctx.http)
      .patch(api(`/${shop.id}`))
      .set('Cookie', owner)
      .send({ production: true })
      .expect(200);
    expect(res.body.instance.production).toBe(true);
    expect(res.body.update).toMatchObject({
      trigger: 'production',
      database: 'keep',
      upgrade: 'none',
    });
    // Domains are changed under /domains since T-084.
    const refused = await request(ctx.http)
      .patch(api(`/${shop.id}`))
      .set('Cookie', admin)
      .send({ domain: 'shop.acme.test' })
      .expect(400);
    expect(refused.body.message).toEqual(['property domain should not exist']);
    // Nothing changed: nothing queued.
    const same = await request(ctx.http)
      .patch(api(`/${shop.id}`))
      .set('Cookie', owner)
      .send({ production: true })
      .expect(200);
    expect(same.body.update).toBeNull();
    // A repository attached to a production instance does not update on push.
    const attached = await attach(shop.id, { url: 'git@h:prod.git' }).expect(
      201,
    );
    expect(attached.body.updateOnPush).toBe(false);
    await request(ctx.http)
      .delete(api(`/${shop.id}/repositories/${attached.body.id}`))
      .set('Cookie', owner)
      .expect(200);
    await deployed(shop.id);
  });

  it('copies into a non-production instance only, from the same server and version', async () => {
    staging = (await create({ name: 'staging' }).expect(201)).body.instance;
    await deployed(staging.id);
    const copy = (into: string, body: object, cookie = owner) =>
      request(ctx.http)
        .post(api(`/${into}/copy`))
        .set('Cookie', cookie)
        .send(body);

    let res = await copy(shop.id, { fromInstanceId: staging.id }).expect(409);
    expect(res.body.message).toMatch(/production/);
    await copy(staging.id, { fromInstanceId: staging.id }).expect(400);
    await copy(staging.id, { fromInstanceId: 'zzzzzzzz' }).expect(404);
    await copy(staging.id, { fromInstanceId: 'bad' }).expect(400);
    const newer = (
      await create({ name: 'newer', odooVersion: '18.0' }).expect(201)
    ).body.instance;
    res = await copy(staging.id, { fromInstanceId: newer.id }).expect(409);
    expect(res.body.message).toMatch(/17\.0/);
    // p1 has no database yet.
    const [p1] = await ctx.dataSource.query(
      `SELECT id FROM instances WHERE name = 'p1'`,
    );
    res = await copy(staging.id, { fromInstanceId: p1.id }).expect(409);
    expect(res.body.message).toMatch(/no database/);

    res = await copy(staging.id, { fromInstanceId: shop.id }, admin).expect(
      202,
    );
    expect(res.body.adminPassword).toBeUndefined();
    expect(res.body.update).toMatchObject({
      trigger: 'copy',
      database: 'copy',
      copyFromId: shop.id,
      upgrade: 'all',
    });
  });

  it('returns only the log after logOffset, and the current step while running', async () => {
    const [update] = await updatesOf(staging.id);
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'running', log = $2 WHERE id = $1`,
      [
        update.runId,
        'line one\nTASK [odoo_instance : Install the Python packages] ***\n',
      ],
    );
    const res = await request(ctx.http)
      .get(api(`/${staging.id}/updates/${update.id}?logOffset=9`))
      .set('Cookie', developer)
      .expect(200);
    expect(res.body).toMatchObject({
      log: 'TASK [odoo_instance : Install the Python packages] ***\n',
      logLength: 64,
      currentStep: 'Install the Python packages',
      status: 'running',
    });
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success' WHERE id = $1`,
      [update.runId],
    );
    const filtered = await request(ctx.http)
      .get(api(`/${staging.id}/updates?trigger=copy&status=success`))
      .set('Cookie', owner)
      .expect(200);
    expect(filtered.body.map((u: { id: string }) => u.id)).toEqual([update.id]);
    expect(filtered.headers['x-total-count']).toBe('1');
  });

  it('lets admins remove a plain instance, and only owners a production one, by its typed name', async () => {
    await request(ctx.http)
      .delete(api(`/${shop.id}`))
      .set('Cookie', admin)
      .send({ confirmName: 'shop' })
      .expect(403);
    const res = await request(ctx.http)
      .delete(api(`/${staging.id}`))
      .set('Cookie', admin)
      .expect(202);
    const job = await queue.getJob(res.body.runId);
    expect(job?.name).toBe('instance.remove');
    expect(job?.data).toEqual({
      instanceId: staging.id,
      runId: res.body.runId,
    });
    expect(
      (
        await request(ctx.http)
          .get(api(`/${staging.id}`))
          .set('Cookie', owner)
      ).body.status,
    ).toBe('removing');
    await request(ctx.http)
      .delete(api(`/${staging.id}`))
      .set('Cookie', owner)
      .expect(409);
    // Nothing changes on an instance being removed.
    await request(ctx.http)
      .post(api(`/${staging.id}/updates`))
      .set('Cookie', owner)
      .send({})
      .expect(409);
    await attach(staging.id, { url: 'git@h:x.git' }).expect(409);

    // A production instance needs its name typed; a plain one needed nothing.
    for (const body of [undefined, {}, { confirmName: 'Shop' }]) {
      const refused = await request(ctx.http)
        .delete(api(`/${shop.id}`))
        .set('Cookie', owner)
        .send(body)
        .expect(400);
      expect(refused.body.message).toMatch(/^confirmName must be/);
    }
    await request(ctx.http)
      .delete(api(`/${shop.id}`))
      .set('Cookie', owner)
      .send({ confirmName: 'shop', other: 1 })
      .expect(400);
    expect(
      (
        await request(ctx.http)
          .get(api(`/${shop.id}`))
          .set('Cookie', owner)
      ).body.status,
    ).not.toBe('removing');
    await request(ctx.http)
      .delete(api(`/${shop.id}`))
      .set('Cookie', owner)
      .send({ confirmName: 'shop' })
      .expect(202);
  });

  it('refuses to delete a server that hosts instances', async () => {
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'failed' WHERE status IN ('queued', 'running')`,
    );
    const res = await request(ctx.http)
      .delete(`/teams/${teamId}/servers/${serverId}`)
      .set('Cookie', owner)
      .expect(409);
    expect(res.body.message).toMatch(/instances/);
  });

  it('lists instances by name, filtered and paginated', async () => {
    const all = await request(ctx.http)
      .get(api('?limit=100'))
      .set('Cookie', owner)
      .expect(200);
    expect(all.body.map((i: { name: string }) => i.name)).toEqual([
      'newer',
      'p1',
      'p2',
      'p3',
      'p4',
      'p5',
      'shop',
      'staging',
      'web',
    ]);
    const found = await request(ctx.http)
      .get(api('?q=example.com'))
      .set('Cookie', owner)
      .expect(200);
    expect(found.body.map((i: { name: string }) => i.name)).toEqual(['web']);
    const removing = await request(ctx.http)
      .get(api('?status=removing'))
      .set('Cookie', owner)
      .expect(200);
    expect(removing.body.map((i: { name: string }) => i.name)).toEqual([
      'shop',
      'staging',
    ]);
  });

  // After the list above: these add instances of their own.
  let later: { id: string };

  it('a branch change before the first deploy queues nothing; after it, an update', async () => {
    later = (await create({ name: 'later' }).expect(201)).body.instance;
    await deployed(later.id); // the instance has a database
    const repository = (
      await attach(later.id, { url: 'git@h:late.git' }).expect(201)
    ).body as Repo;
    const change = (branch: string) =>
      request(ctx.http)
        .patch(api(`/${later.id}/repositories/${repository.id}`))
        .set('Cookie', owner)
        .send({ branch })
        .expect(200);
    const updates = await count('updates');
    const runs = await count('runs');
    const jobs = await queue.getJobCountByTypes('waiting', 'prioritized');

    let res = await change('dev');
    expect(res.body).toMatchObject({
      repository: { branch: 'dev', target: null, deployedCommit: null },
      update: null,
    });
    expect(await count('updates')).toBe(updates);
    expect(await count('runs')).toBe(runs);
    expect(await queue.getJobCountByTypes('waiting', 'prioritized')).toBe(jobs);

    await deployed(later.id); // now deployed
    res = await change('main');
    expect(res.body.update).toMatchObject({
      trigger: 'repository',
      database: 'keep',
    });
    expect(await count('updates')).toBe(updates + 1);
  });

  it("lists branches: an HTTPS address before attaching, an attached repository, never the Enterprise one's", async () => {
    const branchesOf = (url: string | null, cookie = owner, team = teamId) =>
      request(ctx.http)
        .get(api(`/${later.id}/repositories/branches`, team))
        .query(url === null ? {} : { url })
        .set('Cookie', cookie);
    for (const url of [
      null,
      'http://example.test/acme/addons.git',
      'git@github.com:acme/addons.git',
      'file:///etc/passwd',
    ])
      await branchesOf(url).expect(400);

    // Nothing listens on port 1. The success path, over a local smart HTTP
    // responder, is git-http.spec.ts: the API takes https:// only, and
    // wouldn't trust a test certificate.
    const unreachable = "The git host couldn't be reached. Try again later.";
    for (const cookie of [owner, developer]) {
      const res = await branchesOf(
        'https://127.0.0.1:1/acme/addons.git',
        cookie,
      ).expect(422);
      expect(res.body.message).toBe(unreachable);
    }
    await branchesOf('https://127.0.0.1:1/acme/addons.git', outsider).expect(
      404,
    );
    await branchesOf(
      'https://127.0.0.1:1/acme/addons.git',
      outsider,
      otherTeamId,
    ).expect(404);

    const attached = (
      await attach(later.id, {
        url: 'https://127.0.0.1:1/acme/tools.git',
      }).expect(201)
    ).body as Repo;
    const enterprise = (
      await attach(later.id, {
        url: 'https://github.com/odoo/enterprise.git',
        kind: 'enterprise',
      }).expect(201)
    ).body as Repo;
    const branches = (repositoryId: string, cookie = owner) =>
      request(ctx.http)
        .get(api(`/${later.id}/repositories/${repositoryId}/branches`))
        .set('Cookie', cookie);
    expect(
      (await branches(attached.id, developer).expect(422)).body.message,
    ).toBe(unreachable);
    expect((await branches(enterprise.id).expect(400)).body.message).toBe(
      "The Enterprise repository's branch is the instance's Odoo version, 17.0",
    );
    await branches('zzzzzzzz').expect(404);
    await request(ctx.http)
      .get(
        api(`/${later.id}/repositories/${attached.id}/branches`, otherTeamId),
      )
      .set('Cookie', outsider)
      .expect(404);
  });

  it("lists an SSH repository's branches with its deploy key, once the key is added", async () => {
    // Needs the test server: its sample repository has one branch, main. On a
    // fresh test server, the first publish installs git, which takes a while.
    fixture('publish');
    const repository = (
      await attach(later.id, {
        url: 'git@testserver:/srv/git/sample_addons.git',
      }).expect(201)
    ).body as Repo;
    const branches = () =>
      request(ctx.http)
        .get(api(`/${later.id}/repositories/${repository.id}/branches`))
        .set('Cookie', developer);

    const refused = await branches().expect(422);
    expect(refused.body.message).toBe(
      "Zillsh can't read this repository. Add the deploy key to it, then try again.",
    );
    expect(refused.text).not.toMatch(/PRIVATE KEY|Permission denied/);

    fixture('authorize', repository.deployKey);
    const res = await branches().expect(200);
    expect(res.body).toEqual({
      branches: ['main'],
      defaultBranch: 'main',
      truncated: false,
    });
  }, 120_000);

  it('queues nothing on a server whose connection changed, until it is bootstrapped again', async () => {
    // Nothing runs: the server can be edited.
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success' WHERE status IN ('queued', 'running')`,
    );
    const server = await request(ctx.http)
      .patch(`/teams/${teamId}/servers/${serverId}`)
      .set('Cookie', owner)
      .send({ host: 'box2.example.test' })
      .expect(200);
    expect(server.body).toMatchObject({
      status: 'new',
      hostKeyFingerprint: null,
    });

    const updates = await count('updates');
    const runs = await count('runs');
    const deployedRepository = (
      await request(ctx.http)
        .get(api(`/${later.id}/repositories`))
        .set('Cookie', owner)
        .expect(200)
    ).body.find(
      (r: { deployedCommit: string | null }) => r.deployedCommit,
    ) as Repo;
    for (const send of [
      () =>
        request(ctx.http)
          .post(api(`/${later.id}/updates`))
          .send({}),
      () =>
        request(ctx.http)
          .post(api(`/${later.id}/restart`))
          .send({}),
      () =>
        request(ctx.http)
          .patch(api(`/${later.id}/repositories/${deployedRepository.id}`))
          .send({ branch: 'dev' }),
      () =>
        request(ctx.http)
          .delete(api(`/${later.id}`))
          .send({}),
    ]) {
      const res = await send().set('Cookie', owner).expect(409);
      expect(res.body).toMatchObject({
        code: 'server_not_ready',
        message:
          'Server Box is not ready: check its connection and bootstrap it first',
      });
    }
    expect(await count('updates')).toBe(updates);
    expect(await count('runs')).toBe(runs);

    // Once bootstrapped again, it is ready, and updates queue.
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'ready' WHERE id = $1`,
      [serverId],
    );
    await request(ctx.http)
      .post(api(`/${later.id}/updates`))
      .set('Cookie', owner)
      .send({})
      .expect(202);
  });
});
