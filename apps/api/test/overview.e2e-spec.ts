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
  let port = 8100;
  /** An update whose run ended `minutesAgo`, or is still queued. */
  const update = async (
    instanceId: string,
    serverId: string,
    status: string,
    minutesAgo: number,
    current = false,
  ) => {
    const runId = await id(
      `INSERT INTO runs (server_id, playbook, status, created_at, finished_at)
       VALUES ($1, 'instance_deploy', $2, now() - $3 * interval '1 minute',
               CASE WHEN $2::varchar IN ('success', 'failed') THEN now() - $3 * interval '1 minute' END)
       RETURNING id`,
      [serverId, status, minutesAgo],
    );
    const updateId = await id(
      `INSERT INTO updates (instance_id, run_id, trigger, upgrade, database, created_at)
       VALUES ($1, $2, 'push', '"none"', 'keep', now() - $3 * interval '1 minute') RETURNING id`,
      [instanceId, runId, minutesAgo],
    );
    if (current)
      await sql('UPDATE instances SET current_update_id = $2 WHERE id = $1', [
        instanceId,
        updateId,
      ]);
    return updateId;
  };
  /** An instance; `database` as if an update created it, 3 days ago. */
  const instance = async (
    team: string,
    serverId: string,
    instanceId: string,
    name: string,
    { production = false, status = 'running', database = true } = {},
  ) => {
    port += 2;
    await sql(
      `INSERT INTO instances (id, team_id, name, server_id, odoo_version, hostname, production,
                              status, http_port, gevent_port, created_at)
       VALUES ($1, $2, $3, $4, '17.0', $8, $5, $6, $7, $7 + 1, now() - interval '3 days')`,
      [
        instanceId,
        team,
        name,
        serverId,
        production,
        status,
        port,
        `${name}.zill.test`,
      ],
    );
    if (database)
      await update(instanceId, serverId, 'success', 3 * 24 * 60, true);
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
    instanceId: string,
    status: string,
    minutesAgo: number,
  ) =>
    sql(
      `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname,
                            kind, key, status, created_at)
       VALUES ($1, $2, $2, 'n', 'h', 'manual', 'k', $3, now() - $4 * interval '1 minute')`,
      [team, instanceId, status, minutesAgo],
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
      counts: {
        instances: number;
        production: number;
        productionBackedUp: number;
      };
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
      counts: { instances: 0, production: 0, productionBackedUp: 0 },
    });
  });

  it('lists an instance whose latest update failed, until a later update succeeds', async () => {
    const web = await server(teamA, 'web-1');
    const shop = await instance(teamA, web, 'shop0001', 'shop');
    const fixed = await instance(teamA, web, 'fixed001', 'fixed');
    const failed = await update(shop, web, 'failed', 10);
    await update(fixed, web, 'failed', 30);
    await update(fixed, web, 'success', 20); // fixed: a success after the failure

    expect((await overview()).attention).toEqual([
      {
        kind: 'update.failed',
        message: 'Update of shop failed',
        since: expect.any(String),
        link: `/teams/${teamA}/instances/${shop}/updates/${failed}`,
        instanceId: shop,
        serverId: web,
      },
    ]);

    await update(shop, web, 'success', 5);
    const after = await overview();
    expect(after.attention).toEqual([]);
    expect(after.attentionTotal).toBe(0);
  });

  it('keeps a failed update listed while another is queued or running', async () => {
    const web = await server(teamA, 'web-1');
    const shop = await instance(teamA, web, 'shop0001', 'shop');
    const failed = await update(shop, web, 'failed', 10);
    const listed = async () =>
      (await overview()).attention.map((a) => [a.kind, a.link]);
    const failure = [
      'update.failed',
      `/teams/${teamA}/instances/${shop}/updates/${failed}`,
    ];

    await update(shop, web, 'queued', 3);
    expect(await listed()).toEqual([failure]);
    await update(shop, web, 'running', 2);
    expect(await listed()).toEqual([failure]);

    await update(shop, web, 'success', 1);
    expect(await listed()).toEqual([]);
  });

  it('lists a failed creation once, and an instance a removal or restore left failed', async () => {
    const web = await server(teamA, 'web-1');
    // Its creation failed: the update is listed, not the instance too.
    const fresh = await instance(teamA, web, 'fresh001', 'fresh', {
      status: 'failed',
      database: false,
    });
    const creation = await update(fresh, web, 'failed', 20);
    const broken = await instance(teamA, web, 'broken01', 'broken', {
      status: 'failed',
    });
    await sql(
      `INSERT INTO activities (team_id, kind, message, instance_id, created_at)
       VALUES ($1, 'instance.removal_failed', 'Removal of broken failed', $2, now() - interval '5 minutes')`,
      [teamA, broken],
    );
    const { attention } = await overview();
    expect(attention.map((a) => [a.kind, a.message, a.link])).toEqual([
      [
        'instance.failed',
        'Instance broken failed',
        `/teams/${teamA}/instances/${broken}`,
      ],
      [
        'update.failed',
        'Update of fresh failed',
        `/teams/${teamA}/instances/${fresh}/updates/${creation}`,
      ],
    ]);
  });

  it('lists production instances without a backup in 26 hours', async () => {
    const web = await server(teamA, 'web-1');
    const due = await instance(teamA, web, 'due00001', 'due', {
      production: true,
    });
    const fine = await instance(teamA, web, 'fine0001', 'fine', {
      production: true,
    });
    await instance(teamA, web, 'plain001', 'plain'); // not production
    await instance(teamA, web, 'new00001', 'new', {
      production: true,
      database: false, // no database yet: nothing to back up
    });
    await backup(teamA, due, 'success', 27 * 60);
    await backup(teamA, due, 'failed', 60);
    await backup(teamA, fine, 'success', 25 * 60);

    const { attention, counts } = await overview();
    expect(attention).toEqual([
      {
        kind: 'backup.overdue',
        message: 'No backup of due in the last 26 hours',
        since: expect.any(String),
        link: `/teams/${teamA}/instances/${due}/backups`,
        instanceId: due,
        serverId: web,
      },
    ]);
    // Due since its last backup's 26th hour, an hour ago.
    expect(
      Date.now() - Date.parse(attention[0].since as string),
    ).toBeGreaterThan(59 * 60_000);
    expect(counts).toEqual({
      instances: 4,
      production: 3,
      productionBackedUp: 1,
    });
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

  it('lists only production instances, with their cards', async () => {
    const web = await server(teamA, 'web-1');
    const shop = await instance(teamA, web, 'shopmain', 'shop', {
      production: true,
    });
    await instance(teamA, web, 'shopdev1', 'shop-dev');
    const books = await instance(teamA, web, 'booksprd', 'books', {
      production: true,
    });
    await reading(web, shop, 1, 7); // memory_used 7000
    await reading(web, shop, 3, 9);
    await reading(web, books, 6, 5); // older than 5 minutes
    await backup(teamA, shop, 'success', 120);
    await backup(teamA, shop, 'success', 60);
    await backup(teamA, shop, 'failed', 10);

    const { production, productionTotal, counts } = await overview();
    expect(productionTotal).toBe(2);
    expect(counts).toEqual({
      instances: 3,
      production: 2,
      productionBackedUp: 1,
    });
    expect(production).toEqual([
      {
        id: books,
        name: 'books',
        status: 'running',
        production: true,
        edition: 'community',
        serverId: web,
        serverName: 'web-1',
        odooVersion: '17.0',
        domain: null,
        hostname: 'books.zill.test',
        url: 'http://books.zill.test',
        memoryUsed: null,
        memoryLimit: 2147483648,
        cpuPercent: null,
        lastBackup: null,
        firstRepository: null,
        createdAt: expect.any(String),
      },
      expect.objectContaining({
        id: shop,
        name: 'shop',
        memoryUsed: 7000,
        lastBackup: { at: expect.any(String), storage: null },
      }),
    ]);
    const [{ last }] = await sql<{ last: Date }>(
      `SELECT max(created_at) AS last FROM backups WHERE instance_id = $1 AND status = 'success'`,
      [shop],
    );
    expect((production[1].lastBackup as { at: string }).at).toBe(
      last.toISOString(),
    );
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
    const web = await server(teamA, 'web');
    const prod = async (n: number) => {
      const name = `p${String(n).padStart(2, '0')}`;
      const instanceId = `prod${String(n).padStart(4, '0')}`;
      await instance(teamA, web, instanceId, name, { production: true });
      await update(instanceId, web, 'failed', n);
      await reading(web, instanceId, 1, n);
    };
    await prod(1);
    const smallQueries = await queriesOf(teamA);

    // 30 failed servers; 30 production instances, each with a failed update.
    await sql(
      `INSERT INTO servers (team_id, name, host, ssh_user, private_key, public_key, status)
       SELECT $1, 'srv-' || lpad(g::text, 2, '0'), 'h', 'ubuntu', 'enc', 'pub', 'failed'
       FROM generate_series(1, 30) g`,
      [teamA],
    );
    for (let n = 2; n <= 30; n++) await prod(n);

    const big = await overview();
    expect(big.attention).toHaveLength(25);
    // 30 failed updates, 30 overdue backups, 30 failed servers.
    expect(big.attentionTotal).toBe(90);
    expect(big.production).toHaveLength(25);
    expect(big.productionTotal).toBe(30);
    expect(big.production.map((p) => p.name)).toEqual(
      Array.from(
        { length: 25 },
        (_, i) => `p${String(i + 1).padStart(2, '0')}`,
      ),
    );
    expect(big.production.every((p) => typeof p.memoryUsed === 'number')).toBe(
      true,
    );
    expect(big.servers).toHaveLength(25);
    expect(big.serversTotal).toBe(31);
    expect(big.serversByStatus).toMatchObject({ failed: 30, ready: 1 });
    expect(big.counts).toEqual({
      instances: 30,
      production: 30,
      productionBackedUp: 0,
    });

    const bigQueries = await queriesOf(teamA);
    expect(bigQueries).toBe(smallQueries);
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
    const prod = await instance(teamB, theirs, 'theirs01', 'othershop', {
      production: true,
    });
    await update(prod, theirs, 'failed', 1);

    const a = await overview();
    expect(a.attention).toEqual([]);
    expect(a.production).toEqual([]);
    expect(a.servers.map((s) => s.id)).toEqual([mine]);
    expect(a.counts).toEqual({
      instances: 0,
      production: 0,
      productionBackedUp: 0,
    });
    expect(a.serversTotal).toBe(1);
    expect(JSON.stringify(a)).not.toMatch(/theirs|othershop/);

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
