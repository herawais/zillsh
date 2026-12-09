import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { ActivityService } from '../src/modules/activity/activity.service.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests (test-env.ts): queued builds stay queued.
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
  let crm: string;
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
    const projects = ctx.app.get(ProjectsService);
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

    // Projects: one matches by name, one by repository.
    const project = async (
      t: string,
      name: string,
      repo: string,
      serverId: string,
      cookie = owner,
      odooVersion = '17.0',
    ) =>
      (
        await post(
          `/teams/${t}/projects`,
          {
            name,
            gitUrl: `git@example.test:acme/${repo}.git`,
            odooVersion,
            serverId,
          },
          cookie,
        ).expect(201)
      ).body.id as string;
    shop = await project(teamA, 'Needle shop', 'shop', serverA);
    await project(teamA, 'Books', 'needle', serverA, owner, '18.0');
    crm = await project(teamA, 'Crm', 'crm', serverBeta);
    const shopB = await project(teamB, 'Needle B', 'needle', serverB, stranger);

    // Builds of the shop: one matches by message, one by branch.
    const push = (
      t: string,
      p: string,
      branch: string,
      c: string,
      message: string,
    ) => projects.queueBuild(t, p, branch, 'push', null, c.repeat(40), message);
    // Their runs end as the engine would leave them; the last stays queued.
    const finish = (build: { runId: string }, status: string) =>
      ctx.dataSource.query('UPDATE runs SET status = $2 WHERE id = $1', [
        build.runId,
        status,
      ]);
    await finish(
      await push(teamA, shop, 'main', 'a', 'Fix the needle'),
      'success',
    );
    await finish(await push(teamA, shop, 'dev', 'b', 'Tidy'), 'success');
    await finish(await push(teamA, shop, 'needle-x', 'c', 'Start'), 'failed');
    await projects.queueBuild(teamA, shop, 'main', 'manual', ownerId);
    await push(teamB, shopB, 'main', 'a', 'Needle in B');

    // Server runs: four deploys from the builds, plus two bootstraps.
    for (const t of [1, 2])
      await ctx.dataSource.query(
        `INSERT INTO runs (server_id, playbook, status, created_at)
         VALUES ($1, 'server_bootstrap', 'success', now() - $2 * interval '1 day')`,
        [serverA, t],
      );

    // Backups, inserted as the engine would leave them.
    const instance = async (p: string, branch: string) =>
      (
        (await ctx.dataSource.query(
          `SELECT i.id FROM instances i JOIN branches b ON b.id = i.branch_id
           WHERE b.project_id = $1 AND b.name = $2`,
          [p, branch],
        )) as { id: string }[]
      )[0].id;
    const backup = (
      t: string,
      p: string,
      instanceId: string | null,
      hostname: string,
      status = 'success',
    ) =>
      ctx.dataSource.query(
        `INSERT INTO backups (team_id, project_id, instance_id, source_instance_id,
                              source_hostname, kind, key, status)
         VALUES ($1, $2, $3, $4, $5, 'manual', 'k', $6)`,
        [t, p, instanceId, instanceId ?? 'gone0000', hostname, status],
      );
    const main = await instance(shop, 'main');
    await backup(teamA, shop, main, 'shop-prod.zill.test', 'failed');
    await backup(teamA, shop, main, 'needle-main.zill.test');
    await backup(
      teamA,
      shop,
      await instance(shop, 'dev'),
      'needle-dev.zill.test',
      'running',
    );
    await backup(teamA, crm, null, 'crm.zill.test');
    await backup(
      teamB,
      shopB,
      await instance(shopB, 'main'),
      'needle-b.other.test',
    );

    // Server statuses, as bootstraps and health checks would leave them.
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'ready' WHERE id = ANY($1)`,
      [[serverA, serverBeta, serverB]],
    );
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'unreachable' WHERE id = $1`,
      [gamma],
    );

    // Activity: more than a default page; every third row matches.
    for (let n = 0; n < 30; n++)
      await activity.record({
        teamId: teamA,
        kind: 'build.succeeded',
        message: n % 3 ? `Seeded event ${n}` : `Seeded needle ${n}`,
      });
    await activity.record({
      teamId: teamA,
      kind: 'backup.failed',
      message: 'Seeded backup',
    });
    await activity.record({
      teamId: teamB,
      kind: 'build.succeeded',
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
        name: 'projects',
        path: `${a}/projects`,
        q: 'NEEDLE',
        matches: (r) => has('needle', r.name, r.gitUrl),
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
        name: 'builds',
        path: `${a}/projects/${shop}/builds`,
        q: 'NEEDLE',
        matches: (r) => has('needle', r.branch, r.commit, r.commitMessage),
        total: 4,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: 'builds of a branch',
        path: `${a}/projects/${shop}/builds?branch=main`,
        q: 'AAAAAAA',
        matches: (r) => has('aaaaaaa', r.branch, r.commit, r.commitMessage),
        total: 2,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: 'backups',
        path: `${a}/backups`,
        q: 'NEEDLE',
        matches: (r) => has('needle', r.hostname),
        total: 4,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: "a project's backups",
        path: `${a}/backups?projectId=${shop}`,
        q: 'DEV',
        matches: (r) => has('dev', r.hostname),
        total: 3,
        order: 'newest',
        key: 'createdAt',
      },
      {
        name: "an instance's backups",
        path: `${a}/backups?instanceId=${main}`,
        q: 'MAIN',
        matches: (r) => has('main', r.hostname),
        total: 2,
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
        total: 6,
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
      expect((await page(`/teams/${teamA}/projects?q=${q}`)).total).toBe(0);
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
    await page(`/teams/${teamA}/projects?q=${'x'.repeat(100)}`);
  });

  it("another team's rows never count", async () => {
    for (const list of lists.filter((l) => l.path !== '/teams')) {
      // Team B is invisible to the owner, and team A to the stranger.
      await get(list.path, stranger).expect(404);
      await get(list.path.replace(teamA, teamB)).expect(404);
    }
    const b = `/teams/${teamB}`;
    for (const path of [
      `${b}/projects`,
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

  it('projects filter by Odoo version and server before counting', async () => {
    const path = `/teams/${teamA}/projects`;
    const names = (rows: Row[]) => rows.map((r) => r.name);
    const v17 = await page(`${path}?odooVersion=17.0`);
    expect(names(v17.rows)).toEqual(['Crm', 'Needle shop']);
    expect(v17.total).toBe(2);
    expect(await page(`${path}?odooVersion=17.0&limit=1&offset=1`)).toEqual({
      rows: v17.rows.slice(1),
      total: 2,
    });
    const v18 = await page(`${path}?odooVersion=18.0&q=needle`);
    expect(names(v18.rows)).toEqual(['Books']);
    expect(v18.total).toBe(1);
    expect((await page(`${path}?odooVersion=19.0`)).total).toBe(0);

    const onA = await page(`${path}?serverId=${serverA}`);
    expect(names(onA.rows)).toEqual(['Books', 'Needle shop']);
    expect(onA.total).toBe(2);
    const onBeta = await page(
      `${path}?serverId=${serverBeta}&odooVersion=17.0`,
    );
    expect(names(onBeta.rows)).toEqual(['Crm']);
    expect(onBeta.total).toBe(1);
    // Another team's server matches nothing here.
    expect((await page(`${path}?serverId=${serverB}`)).total).toBe(0);
    for (const bad of ['odooVersion=15.0', 'odooVersion=17', 'serverId=abc'])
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

  it("builds filter by their run's status before counting", async () => {
    const path = `/teams/${teamA}/projects/${shop}/builds`;
    const succeeded = await page(`${path}?status=success`);
    expect(succeeded.rows.map((r) => r.branch)).toEqual(['dev', 'main']);
    expect(succeeded.rows.every((r) => r.status === 'success')).toBe(true);
    expect(succeeded.total).toBe(2);
    expect(await page(`${path}?status=success&limit=1`)).toEqual({
      rows: succeeded.rows.slice(0, 1),
      total: 2,
    });
    const failed = await page(`${path}?status=failed&q=needle`);
    expect(failed.rows.map((r) => r.branch)).toEqual(['needle-x']);
    expect(failed.total).toBe(1);
    const queuedMain = await page(`${path}?status=queued&branch=main`);
    expect(queuedMain.total).toBe(1);
    expect(queuedMain.rows[0]).toMatchObject({
      commit: null,
      status: 'queued',
    });
    expect((await page(`${path}?status=running`)).total).toBe(0);
    for (const bad of ['status=done', 'status=SUCCESS'])
      await get(`${path}?${bad}`).expect(400);
  });

  it('backups filter by status before counting', async () => {
    const path = `/teams/${teamA}/backups`;
    const succeeded = await page(`${path}?status=success`);
    // Team B's successful backup never counts.
    expect(succeeded.rows.map((r) => r.hostname)).toEqual([
      'crm.zill.test',
      'needle-main.zill.test',
    ]);
    expect(succeeded.total).toBe(2);
    expect(await page(`${path}?status=success&limit=1&offset=1`)).toEqual({
      rows: succeeded.rows.slice(1),
      total: 2,
    });
    const failed = await page(`${path}?status=failed&projectId=${shop}`);
    expect(failed.rows.map((r) => r.hostname)).toEqual(['shop-prod.zill.test']);
    expect(failed.total).toBe(1);
    expect((await page(`${path}?status=running&q=needle`)).total).toBe(1);
    expect((await page(`${path}?status=queued`)).total).toBe(0);
    for (const bad of ['status=done', 'status=Success'])
      await get(`${path}?${bad}`).expect(400);
  });

  it('each project in the list carries its branch count', async () => {
    const path = `/teams/${teamA}/projects`;
    const { rows } = await page(path);
    expect(
      Object.fromEntries(rows.map((r) => [r.name, r.branchCount])),
    ).toEqual({ Books: 0, Crm: 0, 'Needle shop': 3 });
    expect((await page(`${path}?q=shop&limit=1`)).rows).toEqual([
      expect.objectContaining({ name: 'Needle shop', branchCount: 3 }),
    ]);
    // The project itself says the same.
    const detail = (await get(`${path}/${shop}`).expect(200)).body as {
      branchCount: number;
      branches: unknown[];
    };
    expect(detail.branchCount).toBe(3);
    expect(detail.branches).toHaveLength(3);
    expect((await page(`/teams/${teamB}/projects`, stranger)).rows).toEqual([
      expect.objectContaining({ name: 'Needle B', branchCount: 1 }),
    ]);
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
    const group = await page(`${path}?kind=build&limit=100`);
    expect(group.rows.every((r) => String(r.kind).startsWith('build.'))).toBe(
      true,
    );
    expect(group.total).toBe(group.rows.length);
    expect(group.rows.some((r) => r.message === 'Seeded backup')).toBe(false);
    await get(`${path}?kind=nonsense`).expect(400);
    await get(`${path}?kind=build.`).expect(400);
  });
});
