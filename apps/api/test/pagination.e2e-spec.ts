import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { ActivityService } from '../src/modules/activity/activity.service.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests (test-env.ts): queued updates stay queued.
const password = 'a long enough password';
type Row = Record<string, unknown>;

interface List {
  name: string;
  path: string;
  /** Searched for in another letter case than the data, to prove it ignores case. */
  q: string;
  /** What `q` should match, checked against each returned row. */
  matches: (row: Row) => boolean;
  /** Team A's full count, known from the seed or counted in SQL, not by the API. */
  total: number;
  /** How rows are ordered. */
  order: 'name' | 'newest';
  /** The row field holding the sort key. */
  key: string;
}

const has = (needle: string, ...values: unknown[]) =>
  values.some((v) => typeof v === 'string' && v.toLowerCase().includes(needle));

describe('pagination and search on list endpoints', { timeout: 60_000 }, () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: string;
  let stranger: string;
  let teamA: string;
  let teamB: string;
  let serverA: string;
  let serverBeta: string;
  let serverB: string;
  let shop: string;
  let lists: List[];

  const get = (path: string, cookie = owner) =>
    request(ctx.http).get(path).set('Cookie', cookie);
  const page = async (path: string, cookie = owner) => {
    const res = await get(path, cookie).expect(200);
    const total = res.headers['x-total-count'] as string | undefined;
    expect(total, `${path}: X-Total-Count`).toMatch(/^\d+$/);
    expect(Array.isArray(res.body), `${path}: an array body`).toBe(true);
    return { rows: res.body as Row[], total: Number(total) };
  };
  const withQuery = (path: string, query: string) =>
    `${path}${path.includes('?') ? '&' : '?'}${query}`;
  const post = (path: string, body: object, cookie = owner) =>
    request(ctx.http).post(path).set('Cookie', cookie).send(body);
  const join = async (
    team: string,
    role: string,
    name: string,
    email: string,
  ) => {
    const { token } = (
      await post(`/teams/${team}/invites`, { role }).expect(201)
    ).body as { token: string };
    return sessionCookie(
      await request(ctx.http)
        .post(`/invites/${token}/accept`)
        .send({ name, email, password })
        .expect(200),
    );
  };
  const count = async (sql: string, params: unknown[]) =>
    Number(((await ctx.dataSource.query(sql, params)) as { n: string }[])[0].n);

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    await ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE)).obliterate({
      force: true,
    });
    const activity = ctx.app.get(ActivityService);

    owner = sessionCookie(
      await request(ctx.http).post('/setup').send({
        name: 'Owner',
        email: 'owner@example.test',
        password,
        token: SETUP_TOKEN,
      }),
    );
    const ownerId = (await get('/auth/me').expect(200)).body.id as string;
    const team = async (name: string, cookie = owner) =>
      (await post('/teams', { name }, cookie).expect(201)).body.id as string;
    teamA = await team('Acme');
    await team('Needle corp');
    await team('Needle labs');
    await team('Zeta');
    await request(ctx.http)
      .patch(`/teams/${teamA}`)
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);

    // Team B belongs to the stranger alone, and matches every search too.
    teamB = await team('Needle other');
    stranger = await join(
      teamB,
      'owner',
      'Stranger Needle',
      'stranger.needle@example.test',
    );
    await request(ctx.http)
      .delete(`/teams/${teamB}/members/${ownerId}`)
      .set('Cookie', owner)
      .expect(204);
    await request(ctx.http)
      .patch(`/teams/${teamB}`)
      .set('Cookie', stranger)
      .send({ baseDomain: 'other.test' })
      .expect(200);

    // Team A: members, then pending invites.
    await join(teamA, 'developer', 'Ada Needle', 'ada@example.test');
    await join(teamA, 'developer', 'Bob', 'bob.needle@example.test');
    await join(teamA, 'admin', 'Cy', 'cy@example.test');
    for (const role of ['admin', 'developer', 'developer'])
      await post(`/teams/${teamA}/invites`, { role }).expect(201);
    await post(
      `/teams/${teamB}/invites`,
      { role: 'developer' },
      stranger,
    ).expect(201);

    // Servers: one matches by name, one by host.
    const server = async (
      t: string,
      name: string,
      host: string,
      cookie = owner,
    ) =>
      (
        await post(
          `/teams/${t}/servers`,
          { name, host, user: 'ubuntu' },
          cookie,
        ).expect(201)
      ).body.id as string;
    serverA = await server(teamA, 'Needle one', 'a.example.test');
    serverBeta = await server(teamA, 'Beta', 'needle.example.test');
    const gamma = await server(teamA, 'Gamma', 'g.example.test');
    serverB = await server(
      teamB,
      'Needle B',
      'needle-b.example.test',
      stranger,
    );

    // Instances need a ready server.
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'ready' WHERE id = ANY($1)`,
      [[serverA, serverBeta, serverB]],
    );
    // Instances: one matches by name, one by host name.
    const instance = async (
      t: string,
      name: string,
      serverId: string,
      cookie = owner,
      extra: object = {},
    ) =>
      (
        await post(
          `/teams/${t}/instances`,
          { name, odooVersion: '17.0', serverId, ...extra },
          cookie,
        ).expect(201)
      ).body.instance.id as string;
    shop = await instance(teamA, 'needle-shop', serverA);
    await instance(teamA, 'books', serverA, owner, {
      odooVersion: '18.0',
      domain: 'books.needle.test',
    });
    const crm = await instance(teamA, 'crm', serverBeta);
    const shopB = await instance(teamB, 'needle-b', serverB, stranger);

    // Updates of the shop, as pushes would leave them: one matches by
    // commit message, one by branch. Their runs end as the engine would
    // leave them; the last stays queued.
    const update = async (
      instanceId: string,
      serverId: string,
      trigger: string,
      status: string,
      repository?: { branch: string; c: string; message: string },
    ) => {
      const [{ id: runId }] = (await ctx.dataSource.query(
        `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'instance_deploy', $2) RETURNING id`,
        [serverId, status],
      )) as { id: string }[];
      await ctx.dataSource.query(
        `INSERT INTO updates (instance_id, run_id, trigger, upgrade, database, repositories)
         VALUES ($1, $2, $3, '"none"', 'keep', $4)`,
        [
          instanceId,
          runId,
          trigger,
          JSON.stringify(
            repository
              ? [
                  {
                    id: 'repo0001',
                    name: 'acme/shop',
                    branch: repository.branch,
                    commit: repository.c.repeat(40),
                    commitMessage: repository.message,
                  },
                ]
              : [],
          ),
        ],
      );
    };
    // The creations succeeded.
    await ctx.dataSource.query(`UPDATE runs SET status = 'success'`);
    await update(shop, serverA, 'push', 'success', {
      branch: 'main',
      c: 'a',
      message: 'Fix the needle',
    });
    await update(shop, serverA, 'push', 'success', {
      branch: 'dev',
      c: 'b',
      message: 'Tidy',
    });
    await update(shop, serverA, 'push', 'failed', {
      branch: 'needle-x',
      c: 'c',
      message: 'Start',
    });
    await update(shop, serverA, 'manual', 'queued');
    await update(shopB, serverB, 'push', 'success', {
      branch: 'main',
      c: 'a',
      message: 'Needle in B',
    });

    // Server runs: the deploys of the creations and updates, plus two bootstraps.
    for (const t of [1, 2])
      await ctx.dataSource.query(
        `INSERT INTO runs (server_id, playbook, status, created_at)
         VALUES ($1, 'server_bootstrap', 'success', now() - $2 * interval '1 day')`,
        [serverA, t],
      );

    // Backups, inserted as the engine would leave them.
    const backup = (
      t: string,
      instanceId: string | null,
      name: string,
      hostname: string,
      status = 'success',
    ) =>
      ctx.dataSource.query(
        `INSERT INTO backups (team_id, instance_id, source_instance_id,
                              source_name, source_hostname, kind, key, status)
         VALUES ($1, $2, $3, $4, $5, 'manual', 'k', $6)`,
        [t, instanceId, instanceId ?? 'gone0000', name, hostname, status],
      );
    await backup(teamA, shop, 'shop', 'shop-prod.zill.test', 'failed');
    await backup(teamA, shop, 'needle-shop', 'needle-shop.zill.test');
    await backup(teamA, shop, 'shop', 'shop-dev.zill.test', 'running');
    await backup(teamA, crm, 'crm', 'crm.zill.test');
    await backup(teamA, null, 'old', 'old.zill.test');
    await backup(teamB, shopB, 'needle-b', 'needle-b.other.test');

    // Server statuses, as bootstraps and health checks would leave them.
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'unreachable' WHERE id = $1`,
      [gamma],
    );
    // Instance statuses, as their updates would leave them.
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'running' WHERE id = ANY($1)`,
      [[shop, crm, shopB]],
    );

    // Activity: more than a default page; every third row matches.
    for (let n = 0; n < 30; n++)
      await activity.record({
        teamId: teamA,
        kind: 'update.succeeded',
        message: n % 3 ? `Seeded event ${n}` : `Seeded needle ${n}`,
      });
    await activity.record({
      teamId: teamA,
      kind: 'backup.failed',
      message: 'Seeded backup',
    });
    await activity.record({
      teamId: teamB,
      kind: 'update.succeeded',
      message: 'Needle elsewhere',
    });

    const a = `/teams/${teamA}`;
    lists = [
      {
        name: 'teams',
        path: '/teams',
        q: 'NEEDLE',
        matches: (r) => has('needle', r.name),
        total: 4,
        order: 'name',
        key: 'name',
      },
      {
        name: 'instances',
        path: `${a}/instances`,
        q: 'NEEDLE',
        matches: (r) => has('needle', r.name, r.hostname),
        total: 3,
        order: 'name',
        key: 'name',
      },
      {
        name: 'servers',
        path: `${a}/servers`,
        q: 'NEEDLE',
        matches: (r) => has('needle', r.name, r.host),
        total: 3,
        order: 'name',
        key: 'name',
      },
      {
        name: 'updates',
        path: `${a}/instances/${shop}/updates`,
        q: 'NEEDLE',
        matches: (r) => has('needle', JSON.stringify(r.repositories)),
        total: 5,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: 'updates by trigger',
        path: `${a}/instances/${shop}/updates?trigger=push`,
        q: 'AAAAAAA',
        matches: (r) => has('aaaaaaa', JSON.stringify(r.repositories)),
        total: 3,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: 'backups',
        path: `${a}/backups`,
        q: 'NEEDLE',
        matches: (r) => has('needle', r.name, r.hostname),
        total: 5,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: "an instance's backups",
        path: `${a}/instances/${shop}/backups`,
        q: 'DEV',
        matches: (r) => has('dev', r.name, r.hostname),
        total: 3,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: 'backups of an instance, by filter',
        path: `${a}/backups?instanceId=${shop}`,
        q: 'PROD',
        matches: (r) => has('prod', r.name, r.hostname),
        total: 3,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: 'activity',
        path: `${a}/activity`,
        q: 'NEEDLE',
        matches: (r) => has('needle', r.message),
        total: await count(
          'SELECT count(*) AS n FROM activities WHERE team_id = $1',
          [teamA],
        ),
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: 'members',
        path: `${a}/members`,
        q: 'NEEDLE',
        matches: (r) => has('needle', r.name, r.email),
        total: 4,
        order: 'name',
        key: 'name',
      },
      {
        name: 'invites',
        path: `${a}/invites`,
        q: 'DEV',
        matches: (r) => has('dev', r.role),
        total: 3,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: "a server's runs",
        path: `${a}/servers/${serverA}/runs`,
        q: 'BOOTSTRAP',
        matches: (r) => has('bootstrap', r.playbook),
        total: await count(
          'SELECT count(*) AS n FROM runs WHERE server_id = $1',
          [serverA],
        ),
        order: 'newest',
        key: 'createdAt',
      },
    ];
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('each list returns at most limit rows from offset, and X-Total-Count is the full count', async () => {
    for (const list of lists) {
      const all = await page(withQuery(list.path, 'limit=100'));
      expect(all.total, list.name).toBe(list.total);
      expect(all.rows, list.name).toHaveLength(Math.min(list.total, 100));
      const keys = all.rows.map((r) => String(r[list.key]));
      const sorted = [...keys].sort();
      expect(keys, `${list.name}: order`).toEqual(
        list.order === 'name' ? sorted : sorted.reverse(),
      );

      const window = await page(withQuery(list.path, 'limit=2&offset=1'));
      expect(window.total, list.name).toBe(list.total);
      expect(window.rows, list.name).toEqual(all.rows.slice(1, 3));

      const past = await page(withQuery(list.path, `offset=${list.total}`));
      expect(past.rows, list.name).toEqual([]);
      expect(past.total, list.name).toBe(list.total);
    }
    // Without a limit, a page holds 25 rows.
    const activity = lists.find((l) => l.name === 'activity')!;
    expect(activity.total).toBeGreaterThan(25);
    const first = await page(activity.path);
    expect(first.rows).toHaveLength(25);
    expect(first.total).toBe(activity.total);
  });

  it('q filters before counting', async () => {
    for (const list of lists) {
      const all = (await page(withQuery(list.path, 'limit=100'))).rows;
      const expected = all.filter(list.matches);
      expect(expected.length, `${list.name}: the seed matches`).toBeGreaterThan(
        0,
      );
      expect(expected.length, `${list.name}: the seed filters`).toBeLessThan(
        all.length,
      );

      const q = `q=${encodeURIComponent(list.q)}`;
      const found = await page(withQuery(list.path, `${q}&limit=100`));
      expect(found.total, list.name).toBe(expected.length);
      expect(found.rows, list.name).toEqual(expected);

      const one = await page(withQuery(list.path, `${q}&limit=1&offset=1`));
      expect(one.total, list.name).toBe(expected.length);
      expect(one.rows, list.name).toEqual(expected.slice(1, 2));
    }
    // Searched as text: % and _ match only themselves.
    for (const q of ['%25', '_'])
      expect((await page(`/teams/${teamA}/instances?q=${q}`)).total).toBe(0);
  });

  it('limit over 100 or a negative offset is 400', async () => {
    const bad = [
      'limit=101',
      'limit=0',
      'limit=ten',
      'offset=-1',
      'offset=1.5',
      `q=${'x'.repeat(101)}`,
    ];
    for (const list of lists)
      for (const query of bad)
        await get(withQuery(list.path, query)).expect(400);
    // The longest search is still fine.
    await page(`/teams/${teamA}/instances?q=${'x'.repeat(100)}`);
  });

  it("another team's rows never count", async () => {
    for (const list of lists.filter((l) => l.path !== '/teams')) {
      // Team B is invisible to the owner, and team A to the stranger.
      await get(list.path, stranger).expect(404);
      await get(list.path.replace(teamA, teamB)).expect(404);
    }
    const b = `/teams/${teamB}`;
    for (const path of [
      `${b}/instances`,
      `${b}/servers`,
      `${b}/backups`,
      `${b}/activity`,
      `${b}/members`,
      `${b}/invites`,
    ])
      expect((await page(path, stranger)).total, path).toBeGreaterThan(0);
    // Team A's counts stay its own, searched or not.
    for (const list of lists) {
      const all = await page(withQuery(list.path, 'limit=100'));
      expect(all.total, list.name).toBe(list.total);
      const found = await page(withQuery(list.path, `q=${list.q}`));
      expect(found.total, list.name).toBe(all.rows.filter(list.matches).length);
    }
    // The teams list is the user's own: the stranger's team never counts.
    expect((await page('/teams?q=needle')).total).toBe(2);
    expect((await page('/teams?q=needle', stranger)).total).toBe(1);
  });

  it('instances filter by status before counting', async () => {
    const path = `/teams/${teamA}/instances`;
    const running = await page(`${path}?status=running`);
    // Team B's running instance never counts.
    expect(running.rows.map((r) => r.name)).toEqual(['crm', 'needle-shop']);
    expect(running.total).toBe(2);
    expect(await page(`${path}?status=running&limit=1&offset=1`)).toEqual({
      rows: running.rows.slice(1),
      total: 2,
    });
    const creating = await page(`${path}?status=creating&q=needle`);
    expect(creating.rows.map((r) => r.name)).toEqual(['books']);
    expect(creating.total).toBe(1);
    expect((await page(`${path}?status=failed`)).total).toBe(0);
    for (const bad of ['status=done', 'status=Running'])
      await get(`${path}?${bad}`).expect(400);
  });

  it('servers filter by status before counting', async () => {
    const path = `/teams/${teamA}/servers`;
    const ready = await page(`${path}?status=ready`);
    // Team B's ready server never counts.
    expect(ready.rows.map((r) => r.name)).toEqual(['Beta', 'Needle one']);
    expect(ready.rows.every((r) => r.status === 'ready')).toBe(true);
    expect(ready.total).toBe(2);
    expect(await page(`${path}?status=ready&limit=1&offset=1`)).toEqual({
      rows: ready.rows.slice(1),
      total: 2,
    });
    const one = await page(`${path}?status=ready&q=one`);
    expect(one.rows.map((r) => r.name)).toEqual(['Needle one']);
    expect(one.total).toBe(1);
    expect((await page(`${path}?status=unreachable`)).total).toBe(1);
    expect((await page(`${path}?status=new`)).total).toBe(0);
    for (const bad of ['status=online', 'status=Ready'])
      await get(`${path}?${bad}`).expect(400);
  });

  it("updates filter by their run's status and their trigger before counting", async () => {
    const path = `/teams/${teamA}/instances/${shop}/updates`;
    const branches = (rows: Row[]) =>
      rows.map(
        (r) => (r.repositories as { branch: string }[])[0]?.branch ?? null,
      );
    const succeeded = await page(`${path}?status=success&trigger=push`);
    expect(branches(succeeded.rows)).toEqual(['dev', 'main']);
    expect(succeeded.rows.every((r) => r.status === 'success')).toBe(true);
    expect(succeeded.total).toBe(2);
    expect(await page(`${path}?status=success&trigger=push&limit=1`)).toEqual({
      rows: succeeded.rows.slice(0, 1),
      total: 2,
    });
    // The creation succeeded too.
    expect((await page(`${path}?status=success`)).total).toBe(3);
    const failed = await page(`${path}?status=failed&q=needle`);
    expect(branches(failed.rows)).toEqual(['needle-x']);
    expect(failed.total).toBe(1);
    const queued = await page(`${path}?status=queued&trigger=manual`);
    expect(queued.total).toBe(1);
    expect(queued.rows[0]).toMatchObject({
      repositories: [],
      status: 'queued',
    });
    expect((await page(`${path}?status=running`)).total).toBe(0);
    for (const bad of ['status=done', 'status=SUCCESS', 'trigger=build'])
      await get(`${path}?${bad}`).expect(400);
  });

  it('backups filter by status before counting', async () => {
    const path = `/teams/${teamA}/backups`;
    const succeeded = await page(`${path}?status=success`);
    // Team B's successful backup never counts.
    expect(succeeded.rows.map((r) => r.hostname)).toEqual([
      'old.zill.test',
      'crm.zill.test',
      'needle-shop.zill.test',
    ]);
    expect(succeeded.total).toBe(3);
    expect(await page(`${path}?status=success&limit=1&offset=1`)).toEqual({
      rows: succeeded.rows.slice(1, 2),
      total: 3,
    });
    // A removed instance's backup keeps its name and host name.
    expect(succeeded.rows[0]).toMatchObject({ instanceId: null, name: 'old' });
    const failed = await page(`${path}?status=failed&instanceId=${shop}`);
    expect(failed.rows.map((r) => r.hostname)).toEqual(['shop-prod.zill.test']);
    expect(failed.total).toBe(1);
    expect((await page(`${path}?status=running&q=dev`)).total).toBe(1);
    expect((await page(`${path}?status=queued`)).total).toBe(0);
    for (const bad of ['status=done', 'status=Success'])
      await get(`${path}?${bad}`).expect(400);
  });

  it('activity: before keeps working, and offset is ignored with it', async () => {
    const path = `/teams/${teamA}/activity`;
    const all = (await page(`${path}?limit=100`)).rows;
    const cursor = all[4].id as string;
    const older = await page(`${path}?before=${cursor}&limit=3`);
    expect(older.rows).toEqual(all.slice(5, 8));
    // The total counts what the cursor leaves, so "more" is total > rows.
    expect(older.total).toBe(all.length - 5);
    expect(await page(`${path}?before=${cursor}&limit=3&offset=10`)).toEqual(
      older,
    );
    const searched = await page(`${path}?before=${cursor}&q=needle&limit=100`);
    expect(searched.rows).toEqual(
      all.slice(5).filter((r) => has('needle', r.message)),
    );
    expect(searched.total).toBe(searched.rows.length);
  });

  it('activity: kind filters by one kind or a group, before counting', async () => {
    const path = `/teams/${teamA}/activity`;
    const exact = await page(`${path}?kind=backup.failed&limit=100`);
    expect(exact.rows.map((r) => r.message)).toEqual(['Seeded backup']);
    expect(exact.total).toBe(1);
    const group = await page(`${path}?kind=update&limit=100`);
    expect(group.rows.every((r) => String(r.kind).startsWith('update.'))).toBe(
      true,
    );
    expect(group.total).toBe(group.rows.length);
    expect(group.rows.some((r) => r.message === 'Seeded backup')).toBe(false);
    await get(`${path}?kind=nonsense`).expect(400);
    await get(`${path}?kind=update.`).expect(400);
    await get(`${path}?kind=build`).expect(400);
  });
});
