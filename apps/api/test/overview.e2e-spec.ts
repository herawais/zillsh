import request from 'supertest';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

const password = 'a long enough password';
type Item = Record<string, unknown>;

describe('team overview', { timeout: 60_000 }, () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: string;
  let developer: string;
  let teamA: string;
  let teamB: string;

  const sql = async <T = Record<string, unknown>>(
    query: string,
    params: unknown[] = [],
  ) => (await ctx.dataSource.query(query, params)) as T[];
  const id = async (query: string, params: unknown[]) =>
    (await sql<{ id: string }>(query, params))[0].id;

  // Rows as the API and the engine would leave them.
  const server = (team: string, name: string, status = 'ready') =>
    id(
      `INSERT INTO servers (team_id, name, host, ssh_user, private_key, public_key, status)
       VALUES ($1, $2, 'h.example.test', 'ubuntu', 'encrypted', 'ssh-ed25519 AAAA', $3) RETURNING id`,
      [team, name, status],
    );
  const project = (team: string, name: string, serverId: string) =>
    id(
      `INSERT INTO projects (team_id, name, slug, git_url, odoo_version, server_id,
                             deploy_public_key, deploy_private_key, webhook_secret)
       VALUES ($1, $2, $3, 'git@example.test:a/b.git', '17.0', $4, 'pub', 'enc', 'enc')
       RETURNING id`,
      [team, name, name.toLowerCase(), serverId],
    );
  const branch = (projectId: string, name: string, stage = 'development') =>
    id(
      `INSERT INTO branches (project_id, name, stage) VALUES ($1, $2, $3) RETURNING id`,
      [projectId, name, stage],
    );
  /** A build whose run ended `minutesAgo`, or is still queued. */
  const build = async (
    branchId: string,
    serverId: string,
    status: string,
    minutesAgo: number,
  ) => {
    const runId = await id(
      `INSERT INTO runs (server_id, playbook, status, created_at, finished_at)
       VALUES ($1, 'instance_deploy', $2, now() - $3 * interval '1 minute',
               CASE WHEN $2::varchar IN ('success', 'failed') THEN now() - $3 * interval '1 minute' END)
       RETURNING id`,
      [serverId, status, minutesAgo],
    );
    return id(
      `INSERT INTO builds (branch_id, run_id, trigger, created_at)
       VALUES ($1, $2, 'push', now() - $3 * interval '1 minute') RETURNING id`,
      [branchId, runId, minutesAgo],
    );
  };
  let port = 8100;
  const instance = async (
    branchId: string,
    serverId: string,
    instanceId: string,
    hostname: string,
  ) => {
    port += 2;
    await sql(
      `INSERT INTO instances (id, branch_id, server_id, http_port, gevent_port, hostname, status)
       VALUES ($1, $2, $3, $4, $4 + 1, $5, 'running')`,
      [instanceId, branchId, serverId, port, hostname],
    );
    return instanceId;
  };
  const alert = (
    serverId: string,
    kind: string,
    minutesAgo: number,
    resolved = false,
  ) =>
    sql(
      `INSERT INTO alerts (server_id, kind, opened_at, resolved_at)
       VALUES ($1, $2, now() - $3 * interval '1 minute', CASE WHEN $4 THEN now() END)`,
      [serverId, kind, minutesAgo, resolved],
    );
  const reading = (
    serverId: string,
    instanceId: string | null,
    minutesAgo: number,
    value: number,
  ) =>
    sql(
      `INSERT INTO metrics (server_id, instance_id, at, load1, memory_used, memory_total, disk_used, disk_total)
       VALUES ($1, $2, now() - $3 * interval '1 minute', $4::int, $4::int * 1000, 8000000, $4::int * 2000, 9000000)`,
      [serverId, instanceId, minutesAgo, value],
    );
  const backup = (
    team: string,
    projectId: string,
    instanceId: string,
    status: string,
    minutesAgo: number,
  ) =>
    sql(
      `INSERT INTO backups (team_id, project_id, instance_id, source_instance_id, source_hostname,
                            kind, key, status, created_at)
       VALUES ($1, $2, $3, $3, 'h', 'manual', 'k', $4, now() - $5 * interval '1 minute')`,
      [team, projectId, instanceId, status, minutesAgo],
    );

  const overview = async (team = teamA, cookie = owner) =>
    (
      await request(ctx.http)
        .get(`/teams/${team}/overview`)
        .set('Cookie', cookie)
        .expect(200)
    ).body as {
      attention: Item[];
      attentionTotal: number;
      production: Item[];
      productionTotal: number;
      servers: Item[];
      serversTotal: number;
      serversByStatus: Record<string, number>;
      counts: { projects: number; instances: number };
    };
  /** The database queries one request makes, from the session check on. */
  const queriesOf = async (team: string) => {
    const spy = vi.spyOn(PostgresQueryRunner.prototype, 'query');
    try {
      await overview(team);
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  };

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
        .send({ name: 'Acme' })
        .expect(201)
    ).body.id;
    const { token } = (
      await request(ctx.http)
        .post(`/teams/${teamA}/invites`)
        .set('Cookie', owner)
        .send({ role: 'developer' })
        .expect(201)
    ).body as { token: string };
    developer = sessionCookie(
      await request(ctx.http)
        .post(`/invites/${token}/accept`)
        .send({ name: 'Dev', email: 'dev@example.test', password })
        .expect(200),
    );
    // Another team, which the owner is not a member of.
    teamB = await id(
      `INSERT INTO teams (name) VALUES ('Other') RETURNING id`,
      [],
    );
  });

  beforeEach(async () => {
    // Empties every team's servers and all that hangs off them; keeps teams and people.
    await sql('TRUNCATE servers CASCADE');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('answers every member with empty lists on an empty team', async () => {
    const empty = await overview(teamA, developer);
    expect(empty).toEqual({
      attention: [],
      attentionTotal: 0,
      production: [],
      productionTotal: 0,
      servers: [],
      serversTotal: 0,
      serversByStatus: {
        new: 0,
        bootstrapping: 0,
        ready: 0,
        unreachable: 0,
        failed: 0,
      },
      counts: { projects: 0, instances: 0 },
    });
  });

  it('lists a branch whose latest build failed, until a later build succeeds', async () => {
    const web = await server(teamA, 'web-1');
    const shop = await project(teamA, 'Shop', web);
    const main = await branch(shop, 'main');
    const fixed = await branch(shop, 'fixed');
    const mainInstance = await instance(
      main,
      web,
      'main0001',
      'main-shop.zill.test',
    );
    const failed = await build(main, web, 'failed', 10);
    await build(fixed, web, 'failed', 30);
    await build(fixed, web, 'success', 20); // fixed: a success after the failure

    expect((await overview()).attention).toEqual([
      {
        kind: 'build.failed',
        message: 'Build of main on Shop failed',
        since: expect.any(String),
        link: `/teams/${teamA}/projects/${shop}/builds/${failed}`,
        projectId: shop,
        branch: 'main',
        instanceId: mainInstance,
        serverId: web,
      },
    ]);

    await build(main, web, 'success', 5);
    const after = await overview();
    expect(after.attention).toEqual([]);
    expect(after.attentionTotal).toBe(0);
  });

  it('keeps a failed build listed while a rebuild is queued or running', async () => {
    const web = await server(teamA, 'web-1');
    const shop = await project(teamA, 'Shop', web);
    const main = await branch(shop, 'main');
    const failed = await build(main, web, 'failed', 10);
    const listed = async () =>
      (await overview()).attention.map((a) => [a.kind, a.link]);
    const failure = [
      'build.failed',
      `/teams/${teamA}/projects/${shop}/builds/${failed}`,
    ];

    await build(main, web, 'queued', 3);
    expect(await listed()).toEqual([failure]);
    await build(main, web, 'running', 2);
    expect(await listed()).toEqual([failure]);

    await build(main, web, 'success', 1);
    expect(await listed()).toEqual([]);
  });

  it('lists a failed bootstrap and each open alert, newest first, but no resolved alert', async () => {
    const broken = await server(teamA, 'broken', 'failed');
    await sql(
      `INSERT INTO runs (server_id, playbook, status, created_at, finished_at)
       VALUES ($1, 'server_bootstrap', 'failed', now() - interval '41 minutes', now() - interval '40 minutes')`,
      [broken],
    );
    const db = await server(teamA, 'db-1', 'unreachable');
    await alert(db, 'unreachable', 30);
    await alert(db, 'disk', 20);
    await alert(db, 'memory', 10);
    const calm = await server(teamA, 'calm');
    await alert(calm, 'memory', 5, true);
    await alert(calm, 'disk', 4, true);

    const { attention, attentionTotal } = await overview();
    expect(
      attention.map((a) => [a.kind, a.message, a.link, a.serverId]),
    ).toEqual([
      [
        'alert.memory',
        'Server db-1 is using over 90 % of its memory',
        `/teams/${teamA}/servers/${db}`,
        db,
      ],
      [
        'alert.disk',
        'Server db-1 is using over 90 % of its disk',
        `/teams/${teamA}/servers/${db}`,
        db,
      ],
      [
        'alert.unreachable',
        'Server db-1 does not answer',
        `/teams/${teamA}/servers/${db}`,
        db,
      ],
      [
        'server.failed',
        'Bootstrap of server broken failed',
        `/teams/${teamA}/servers/${broken}`,
        broken,
      ],
    ]);
    expect(attentionTotal).toBe(4);
    const since = attention.map((a) => Date.parse(a.since as string));
    expect(since).toEqual([...since].sort((a, b) => b - a));
    expect(Date.now() - since[3]).toBeGreaterThan(39 * 60_000); // the bootstrap's end
  });

  it('lists only production instances, with their memory and last backup', async () => {
    const web = await server(teamA, 'web-1');
    const shop = await project(teamA, 'Shop', web);
    const books = await project(teamA, 'Books', web);
    const shopMain = await instance(
      await branch(shop, 'main', 'production'),
      web,
      'shopmain',
      'main-shop.zill.test',
    );
    await instance(
      await branch(shop, 'dev'),
      web,
      'shopdev1',
      'dev-shop.zill.test',
    );
    await instance(
      await branch(shop, 'staging', 'staging'),
      web,
      'shopstag',
      'staging-shop.zill.test',
    );
    const booksProd = await instance(
      await branch(books, 'prod', 'production'),
      web,
      'booksprd',
      'prod-books.zill.test',
    );
    await reading(web, shopMain, 1, 7); // memory_used 7000
    await reading(web, shopMain, 3, 9);
    await reading(web, booksProd, 6, 5); // older than 5 minutes
    await backup(teamA, shop, shopMain, 'success', 120);
    await backup(teamA, shop, shopMain, 'success', 60);
    await backup(teamA, shop, shopMain, 'failed', 10);

    const { production, productionTotal, counts } = await overview();
    expect(productionTotal).toBe(2);
    expect(counts).toEqual({ projects: 2, instances: 4 });
    expect(production).toEqual([
      {
        id: booksProd,
        hostname: 'prod-books.zill.test',
        url: 'http://prod-books.zill.test',
        status: 'running',
        serverId: web,
        memoryUsed: null,
        memoryLimit: 2147483648,
        lastBackupAt: null,
        projectId: books,
        projectName: 'Books',
        branch: 'prod',
      },
      expect.objectContaining({
        id: shopMain,
        projectId: shop,
        projectName: 'Shop',
        branch: 'main',
        memoryUsed: 7000,
        memoryLimit: 2147483648,
        lastBackupAt: expect.any(String),
      }),
    ]);
    const [{ last }] = await sql<{ last: Date }>(
      `SELECT max(created_at) AS last FROM backups WHERE instance_id = $1 AND status = 'success'`,
      [shopMain],
    );
    expect(production[1].lastBackupAt).toBe(last.toISOString());
  });

  it('gives each server its latest reading of the last 5 minutes, or nulls', async () => {
    const alpha = await server(teamA, 'alpha');
    const beta = await server(teamA, 'beta', 'unreachable');
    await server(teamA, 'gamma', 'new');
    await reading(alpha, null, 10, 1);
    await reading(alpha, null, 2, 3);
    await reading(alpha, null, 4, 2);
    await reading(alpha, 'inst0001', 1, 9); // an instance's reading, not the server's
    await reading(beta, null, 6, 4);

    const { servers, serversTotal, serversByStatus } = await overview();
    expect(servers).toEqual([
      {
        id: alpha,
        name: 'alpha',
        status: 'ready',
        readingAt: expect.any(String),
        load1: 3,
        memoryUsed: 3000,
        memoryTotal: 8000000,
        diskUsed: 6000,
        diskTotal: 9000000,
      },
      {
        id: beta,
        name: 'beta',
        status: 'unreachable',
        readingAt: null,
        load1: null,
        memoryUsed: null,
        memoryTotal: null,
        diskUsed: null,
        diskTotal: null,
      },
      expect.objectContaining({
        name: 'gamma',
        status: 'new',
        readingAt: null,
      }),
    ]);
    expect(serversTotal).toBe(3);
    expect(serversByStatus).toEqual({
      new: 1,
      bootstrapping: 0,
      ready: 1,
      unreachable: 1,
      failed: 0,
    });
  });

  it('keeps the totals right past 25 rows, in a fixed number of queries', async () => {
    const emptyQueries = await queriesOf(teamA);

    // 30 failed servers; 30 projects, each with a production instance whose build failed.
    await sql(
      `INSERT INTO servers (team_id, name, host, ssh_user, private_key, public_key, status)
       SELECT $1, 'srv-' || lpad(g::text, 2, '0'), 'h', 'ubuntu', 'enc', 'pub', 'failed'
       FROM generate_series(1, 30) g`,
      [teamA],
    );
    const web = await server(teamA, 'web');
    for (let n = 1; n <= 30; n++) {
      const p = await project(teamA, `P${String(n).padStart(2, '0')}`, web);
      const b = await branch(p, 'main', 'production');
      await instance(
        b,
        web,
        `prod${String(n).padStart(4, '0')}`,
        `p${n}.zill.test`,
      );
      await build(b, web, 'failed', n);
      await reading(web, `prod${String(n).padStart(4, '0')}`, 1, n);
    }

    const big = await overview();
    expect(big.attention).toHaveLength(25);
    expect(big.attentionTotal).toBe(60);
    expect(big.production).toHaveLength(25);
    expect(big.productionTotal).toBe(30);
    expect(big.production.map((p) => p.projectName)).toEqual(
      Array.from(
        { length: 25 },
        (_, i) => `P${String(i + 1).padStart(2, '0')}`,
      ),
    );
    expect(big.production.every((p) => typeof p.memoryUsed === 'number')).toBe(
      true,
    );
    expect(big.servers).toHaveLength(25);
    expect(big.serversTotal).toBe(31);
    expect(big.serversByStatus).toMatchObject({ failed: 30, ready: 1 });
    expect(big.counts).toEqual({ projects: 30, instances: 30 });

    const bigQueries = await queriesOf(teamA);
    expect(bigQueries).toBe(emptyQueries);
    // The session (TypeORM's findOne with a join takes two), the membership,
    // then the overview's five: attention, production, its usage, servers, counts.
    expect(bigQueries).toBe(8);
  });

  it("never shows another team's rows, and answers 404 for another team", async () => {
    // Team B has one of everything; team A has a server of its own.
    const mine = await server(teamA, 'mine');
    const theirs = await server(teamB, 'theirs', 'failed');
    await alert(theirs, 'unreachable', 1);
    await reading(theirs, null, 1, 5);
    const other = await project(teamB, 'Other shop', theirs);
    const prod = await branch(other, 'main', 'production');
    await instance(prod, theirs, 'theirs01', 'main-other.other.test');
    await build(prod, theirs, 'failed', 1);

    const a = await overview();
    expect(a.attention).toEqual([]);
    expect(a.production).toEqual([]);
    expect(a.servers.map((s) => s.id)).toEqual([mine]);
    expect(a.counts).toEqual({ projects: 0, instances: 0 });
    expect(a.serversTotal).toBe(1);
    expect(JSON.stringify(a)).not.toMatch(/theirs|Other shop/);

    await request(ctx.http)
      .get(`/teams/${teamB}/overview`)
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http)
      .get('/teams/00000000-0000-4000-8000-000000000000/overview')
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http).get(`/teams/${teamA}/overview`).expect(401);
  });
});
