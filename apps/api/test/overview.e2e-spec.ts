import request from 'supertest';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner.js';
import {
  createTestApp,
  defaultStorage,
  resetDatabase,
  sessionCookie,
} from './app.js';
import { supportsOf } from '../src/modules/servers/not-a-cluster.js';
import { SETUP_TOKEN } from './test-env.js';

const password = 'a long enough password';
type Item = Record<string, unknown>;

interface Overview {
  tiles: Record<string, Record<string, number>>;
  serverSeries: {
    id: string;
    name: string;
    points: { t: string; cpu: number | null; memory: number | null }[];
  }[];
  updatesPerDay: { day: string; succeeded: number; failed: number }[];
  attention: Item[];
  attentionTotal: number;
  activity: Item[];
  production: Item[];
  productionTotal: number;
}

describe('team overview', { timeout: 120_000 }, () => {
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
      `INSERT INTO metrics (server_id, instance_id, at, load1, memory_used, memory_total, disk_used, disk_total, cpu_count)
       VALUES ($1, $2, now() - $3 * interval '1 minute', $4::int, $4::int * 1000, 8000000, $4::int * 2000, 9000000, 4)`,
      [serverId, instanceId, minutesAgo, value],
    );
  const backup = async (
    team: string,
    instanceId: string,
    status: string,
    minutesAgo: number,
  ) =>
    sql(
      `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname,
                            storage_id, kind, key, status, created_at)
       VALUES ($1, $2, $2, 'n', 'h', $5, 'manual', 'k', $3, now() - $4 * interval '1 minute')`,
      [
        team,
        instanceId,
        status,
        minutesAgo,
        await defaultStorage(ctx.dataSource, team),
      ],
    );
  const activity = (team: string, message: string, minutesAgo: number) =>
    sql(
      `INSERT INTO activities (team_id, kind, message, created_at)
       VALUES ($1, 'member.joined', $2, now() - $3 * interval '1 minute')`,
      [team, message, minutesAgo],
    );

  const overview = async (team = teamA, cookie = owner) =>
    (
      await request(ctx.http)
        .get(`/teams/${team}/overview`)
        .set('Cookie', cookie)
        .expect(200)
    ).body as Overview;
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
    // Empties every team's servers and all that hangs off them, activity
    // included (it references servers); keeps teams and people.
    await sql('TRUNCATE servers CASCADE');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('answers every member with the whole dashboard, at zero on an empty team', async () => {
    const empty = await overview(teamA, developer);
    const today = new Date().toISOString().slice(0, 10);
    expect(empty).toEqual({
      tiles: {
        instances: { running: 0, total: 0, failed: 0 },
        servers: { ready: 0, total: 0, unreachable: 0 },
        backups: { backedUp: 0, total: 0, overdue: 0 },
        alerts: { open: 0, raised: 0 },
        updates: { total: 0, failed: 0 },
      },
      serverSeries: [],
      updatesPerDay: expect.any(Array),
      attention: [],
      attentionTotal: 0,
      activity: [],
      production: [],
      productionTotal: 0,
    });
    expect(empty.updatesPerDay).toHaveLength(14);
    expect(empty.updatesPerDay.at(-1)).toEqual({
      day: today,
      succeeded: 0,
      failed: 0,
    });
  });

  it('fills every part from the rows, each in its shape', async () => {
    const web = await server(teamA, 'web-1');
    const db = await server(teamA, 'db-1', 'unreachable');
    await server(teamA, 'spare', 'new'); // no readings: no series
    const shop = await instance(teamA, web, 'shop0001', 'shop', {
      production: true,
    });
    await instance(teamA, web, 'dev00001', 'shop-dev', { status: 'failed' });
    await update(shop, web, 'failed', 30);
    await backup(teamA, shop, 'success', 60);
    await alert(db, 'unreachable', 10);
    await reading(web, null, 0, 2);
    await reading(web, shop, 0, 7);
    await activity(teamA, 'Dev joined', 5);

    const o = await overview();
    expect(o.tiles).toEqual({
      instances: { running: 1, total: 2, failed: 1 },
      servers: { ready: 1, total: 3, unreachable: 1 },
      backups: { backedUp: 1, total: 1, overdue: 0 },
      alerts: { open: 1, raised: 1 },
      // Both creations, 3 days ago, and the failure.
      updates: { total: 3, failed: 1 },
    });
    expect(o.serverSeries.map((s) => s.name)).toEqual(['web-1']);
    expect(o.serverSeries[0].points).toHaveLength(96);
    expect(o.serverSeries[0].points.at(-1)).toEqual({
      t: expect.any(String),
      cpu: 50, // load 2 on 4 CPUs
      memory: 0, // 2000 bytes of 8 MB, rounded to 0.1 %
    });
    expect(o.updatesPerDay.at(-1)).toMatchObject({ failed: 1 });
    expect(o.attention.map((a) => [a.kind, a.details])).toEqual([
      ['alert.unreachable', 'Server db-1 does not answer'],
      ['update.failed', 'Update of shop failed'],
      // shop-dev's latest update (its creation) succeeded: listed as failed itself.
      ['instance.failed', 'Instance shop-dev failed'],
    ]);
    expect(o.activity).toEqual([
      {
        id: expect.any(String),
        kind: 'member.joined',
        message: 'Dev joined',
        link: null,
        instanceId: null,
        relatedInstanceId: null,
        serverId: null,
        actor: null,
        createdAt: expect.any(String),
      },
    ]);
    expect(o.production).toEqual([
      expect.objectContaining({ id: shop, name: 'shop', memoryUsed: 7000 }),
    ]);
    expect(o.productionTotal).toBe(1);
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
        details: 'Update of shop failed',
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
    expect(attention.map((a) => [a.kind, a.details, a.link])).toEqual([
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

  it('lists production instances without a backup in 26 hours, as the Backups tile counts them', async () => {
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

    const { attention, tiles } = await overview();
    expect(attention).toEqual([
      {
        kind: 'backup.overdue',
        details: 'No backup of due in the last 26 hours',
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
    expect(tiles.backups).toEqual({ backedUp: 1, total: 3, overdue: 1 });
    expect(tiles.instances).toEqual({ running: 4, total: 4, failed: 0 });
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
    await alert(calm, 'disk', 25 * 60, true); // resolved, and raised over a day ago

    const { attention, attentionTotal, tiles } = await overview();
    expect(
      attention.map((a) => [a.kind, a.details, a.link, a.serverId]),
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
    expect(tiles.alerts).toEqual({ open: 3, raised: 4 });
    expect(tiles.servers).toEqual({ ready: 1, total: 3, unreachable: 1 });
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

    const { production, productionTotal } = await overview();
    expect(productionTotal).toBe(2);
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
        supports: supportsOf({ kind: 'ssh', name: 'Box', facts: null }),
        metricsAvailable: true,
        createdAt: expect.any(String),
      },
      expect.objectContaining({
        id: shop,
        name: 'shop',
        memoryUsed: 7000,
        lastBackup: { at: expect.any(String), storage: 'Backups' },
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

  it('shows the last 10 activities, newest first', async () => {
    for (let n = 1; n <= 12; n++) await activity(teamA, `Row ${n}`, 60 - n);
    const { activity: rows } = await overview();
    expect(rows.map((r) => r.message)).toEqual(
      Array.from({ length: 10 }, (_, i) => `Row ${12 - i}`),
    );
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
    expect(big.tiles.servers).toEqual({ ready: 1, total: 31, unreachable: 0 });
    expect(big.tiles.backups).toEqual({ backedUp: 0, total: 30, overdue: 30 });
    // Each instance's creation, 3 days ago, and its failed update.
    expect(big.tiles.updates).toEqual({ total: 60, failed: 30 });

    const bigQueries = await queriesOf(teamA);
    expect(bigQueries).toBe(smallQueries);
    // The session (TypeORM's findOne with a join takes two), the membership,
    // then the overview's seven: tiles, server series, updates per day,
    // attention, activity, production and its usage.
    expect(bigQueries).toBe(10);
  });

  it("never shows another team's rows, and answers 404 for another team", async () => {
    // Team B has one of everything; team A has a server of its own.
    const mine = await server(teamA, 'mine');
    const theirs = await server(teamB, 'theirs', 'failed');
    await alert(theirs, 'unreachable', 1);
    await reading(theirs, null, 1, 5);
    await reading(mine, null, 1, 1);
    const prod = await instance(teamB, theirs, 'theirs01', 'othershop', {
      production: true,
    });
    await update(prod, theirs, 'failed', 1);
    await backup(teamB, prod, 'success', 10);
    await activity(teamB, 'Something in theirs', 1);

    const a = await overview();
    expect(a.attention).toEqual([]);
    expect(a.production).toEqual([]);
    expect(a.activity).toEqual([]);
    expect(a.serverSeries.map((s) => s.id)).toEqual([mine]);
    expect(a.tiles).toEqual({
      instances: { running: 0, total: 0, failed: 0 },
      servers: { ready: 1, total: 1, unreachable: 0 },
      backups: { backedUp: 0, total: 0, overdue: 0 },
      alerts: { open: 0, raised: 0 },
      updates: { total: 0, failed: 0 },
    });
    expect(
      a.updatesPerDay.every((d) => d.succeeded === 0 && d.failed === 0),
    ).toBe(true);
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

  it('answers within 300 ms with 7 days of metrics for 10 servers and 50 instances', async () => {
    // 10 servers, each with 5 instances (half production), and a reading a
    // minute for 7 days from every server and instance: over 600,000 rows.
    await sql(
      `INSERT INTO servers (team_id, name, host, ssh_user, private_key, public_key, status, created_at)
       SELECT $1, 'web-' || lpad(g::text, 2, '0'), 'h', 'ubuntu', 'enc', 'pub', 'ready',
              now() - interval '30 days' + g * interval '1 minute'
       FROM generate_series(1, 10) g`,
      [teamA],
    );
    await sql(
      `INSERT INTO instances (id, team_id, name, server_id, odoo_version, hostname, production,
                              status, http_port, gevent_port, created_at)
       SELECT 'seed' || lpad(n::text, 4, '0'), $1, 'shop-' || n, s.id, '17.0',
              'shop-' || n || '.zill.test', n % 2 = 0, 'running', 8100 + 2 * n, 8101 + 2 * n,
              now() - interval '20 days'
       FROM generate_series(1, 50) n
       JOIN (SELECT id, row_number() OVER (ORDER BY name) AS k FROM servers WHERE team_id = $1) s
         ON s.k = (n - 1) / 5 + 1`,
      [teamA],
    );
    // An update every 7 hours for 14 days per instance, one in seven failed.
    await sql(
      `WITH u AS (
         SELECT i.id AS instance_id, i.server_id, g,
                now() - g * interval '7 hours' AS at, gen_random_uuid() AS run_id
         FROM instances i CROSS JOIN generate_series(1, 48) g WHERE i.team_id = $1
       ), r AS (
         INSERT INTO runs (id, server_id, playbook, status, created_at, finished_at)
         SELECT run_id, server_id, 'instance_deploy',
                CASE WHEN g % 7 = 0 THEN 'failed' ELSE 'success' END, at, at
         FROM u RETURNING id
       )
       INSERT INTO updates (instance_id, run_id, trigger, upgrade, database, created_at)
       SELECT instance_id, run_id, 'push', '"none"', 'keep', at FROM u`,
      [teamA],
    );
    await sql(
      `UPDATE instances i SET current_update_id =
         (SELECT id FROM updates WHERE instance_id = i.id ORDER BY created_at DESC LIMIT 1)
       WHERE team_id = $1`,
      [teamA],
    );
    await sql(
      `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname,
                            storage_id, kind, key, status, created_at)
       SELECT $1, i.id, i.id, i.name, i.hostname, $2, 'scheduled', 'k', 'success', now() - g * interval '1 day'
       FROM instances i CROSS JOIN generate_series(0, 6) g
       WHERE i.team_id = $1 AND i.production`,
      [teamA, await defaultStorage(ctx.dataSource, teamA)],
    );
    await sql(
      `INSERT INTO metrics (server_id, instance_id, at, load1, memory_used, memory_total,
                            disk_used, disk_total, cpu_count)
       SELECT s.id, NULL, m.at, random() * 4, 4e9 + random() * 2e9, 8e9, 4e10, 1e11, 4
       FROM servers s
       CROSS JOIN generate_series(now() - interval '7 days', now(), interval '1 minute') AS m (at)
       WHERE s.team_id = $1`,
      [teamA],
    );
    await sql(
      `INSERT INTO metrics (server_id, instance_id, at, memory_used, cpu_seconds)
       SELECT i.server_id, i.id, m.at, 3e8 + random() * 1e8,
              extract(epoch FROM m.at - now() + interval '7 days') * 0.2
       FROM instances i
       CROSS JOIN generate_series(now() - interval '7 days', now(), interval '1 minute') AS m (at)
       WHERE i.team_id = $1`,
      [teamA],
    );
    await sql(
      `INSERT INTO activities (team_id, kind, message, created_at)
       SELECT $1, 'update.succeeded', 'Update of shop succeeded', now() - g * interval '1 minute'
       FROM generate_series(1, 5000) g`,
      [teamA],
    );
    await sql('ANALYZE');
    const [{ readings }] = await sql<{ readings: number }>(
      'SELECT count(*)::int AS readings FROM metrics',
    );
    expect(readings).toBeGreaterThanOrEqual(600_000);

    const first = await overview(); // warms up the connection pool
    expect(first.serverSeries).toHaveLength(10);
    expect(first.serverSeries.every((s) => s.points.length === 96)).toBe(true);
    expect(first.tiles.instances.total).toBe(50);
    expect(first.productionTotal).toBe(25);
    expect(first.production.every((p) => p.memoryUsed !== null)).toBe(true);
    const times: number[] = [];
    for (let n = 0; n < 5; n++) {
      const start = performance.now();
      await overview();
      times.push(Math.round(performance.now() - start));
    }
    // For the task's Notes: each request's time.
    console.log(`overview with seeded data: ${times.join(', ')} ms`);
    expect(Math.max(...times)).toBeLessThan(300);
  });
});
