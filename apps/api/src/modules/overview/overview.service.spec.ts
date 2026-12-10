import { createTestApp, resetDatabase } from '../../../test/app.js';
import { OverviewService } from './overview.service.js';

// The dashboard's numbers against the test database: bucketing, days and
// the overdue rule happen in SQL, so they are checked on real rows.
describe('OverviewService', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let overview: OverviewService;
  let teamId: string;
  let otherTeamId: string;
  const sql = (query: string, params: unknown[] = []) =>
    ctx.dataSource.query(query, params) as Promise<Record<string, unknown>[]>;
  const id = async (query: string, params: unknown[]) =>
    (await sql(query, params))[0].id as string;

  const server = (name: string, team = teamId, createdMinutesAgo = 0) =>
    id(
      `INSERT INTO servers (team_id, name, host, ssh_user, private_key, public_key, status, created_at)
       VALUES ($1, $2, 'h.example.test', 'ubuntu', 'encrypted', 'ssh-ed25519 AAAA', 'ready',
               now() - $3 * interval '1 minute') RETURNING id`,
      [team, name, createdMinutesAgo],
    );
  /** A server reading at `at`, an SQL expression. */
  const reading = (
    serverId: string,
    at: string,
    load: number,
    cpus: number,
    memoryEighths: number,
  ) =>
    sql(
      `INSERT INTO metrics (server_id, at, load1, memory_used, memory_total, disk_used, disk_total, cpu_count)
       VALUES ($1, ${at}, $2, $3::bigint * 1000, 8000, 1, 10, $4)`,
      [serverId, load, memoryEighths, cpus],
    );
  let port = 8100;
  const instance = async (
    serverId: string,
    name: string,
    { production = true, createdHoursAgo = 72, database = true } = {},
  ) => {
    await sql(
      `INSERT INTO instances (id, team_id, name, server_id, odoo_version, hostname, production,
                              status, http_port, gevent_port, created_at)
       SELECT $1, team_id, $1, id, '17.0', $6, $3, 'running', $4, $4 + 1,
              now() - $5 * interval '1 hour'
       FROM servers WHERE id = $2`,
      [
        name,
        serverId,
        production,
        (port += 2),
        createdHoursAgo,
        `${name}.zill.test`,
      ],
    );
    if (database) {
      const updateId = await update(
        name,
        serverId,
        'success',
        "now() - interval '3 days'",
      );
      await sql('UPDATE instances SET current_update_id = $2 WHERE id = $1', [
        name,
        updateId,
      ]);
    }
    return name;
  };
  /** An update queued at `at`, an SQL expression, whose run ended as `status`. */
  const update = async (
    instanceId: string,
    serverId: string,
    status: string,
    at: string,
  ) => {
    const runId = await id(
      `INSERT INTO runs (server_id, playbook, status, created_at)
       VALUES ($1, 'instance_deploy', $2, ${at}) RETURNING id`,
      [serverId, status],
    );
    return id(
      `INSERT INTO updates (instance_id, run_id, trigger, upgrade, database, created_at)
       VALUES ($1, $2, 'push', '"none"', 'keep', ${at}) RETURNING id`,
      [instanceId, runId],
    );
  };
  const backup = (instanceId: string, status: string, minutesAgo: number) =>
    sql(
      `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname,
                            kind, key, status, created_at)
       SELECT team_id, id, id, name, hostname, 'scheduled', 'k', $2, now() - $3 * interval '1 minute'
       FROM instances WHERE id = $1`,
      [instanceId, status, minutesAgo],
    );

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    overview = ctx.app.get(OverviewService);
    teamId = await id(
      `INSERT INTO teams (name) VALUES ('Ops') RETURNING id`,
      [],
    );
    otherTeamId = await id(
      `INSERT INTO teams (name) VALUES ('Other') RETURNING id`,
      [],
    );
  });

  beforeEach(async () => {
    await sql('TRUNCATE servers CASCADE');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('server series', () => {
    // The bucket the clock is in: readings and the check must share it.
    const CURRENT = `date_bin(interval '15 minutes', now(), timestamptz 'epoch')`;
    beforeEach(async () => {
      const [{ left }] = await sql(
        `SELECT extract(epoch FROM ${CURRENT} + interval '15 minutes' - now()) AS left`,
      );
      if (Number(left) < 3) await new Promise((r) => setTimeout(r, 3_500));
    });

    it('averages each server into 96 buckets of 15 minutes, null where it has no reading', async () => {
      const web = await server('web-1', teamId, 20);
      await reading(web, `${CURRENT} + interval '1 minute'`, 1, 4, 1);
      await reading(web, `${CURRENT} + interval '2 minutes'`, 3, 4, 3);
      // Load 8 on 4 CPUs is a full CPU, never over 100 %.
      await reading(web, `${CURRENT} - interval '14 minutes'`, 8, 4, 8);
      // The first bucket, 95 before the current one.
      await reading(
        web,
        `${CURRENT} - interval '1425 minutes' + interval '14 minutes'`,
        1,
        4,
        2,
      );
      // Older than the first bucket: left out.
      await reading(web, `${CURRENT} - interval '1426 minutes'`, 4, 4, 8);

      const [series] = await overview.serverSeries(teamId);
      const [{ current }] = await sql(`SELECT ${CURRENT} AS current`);
      const points = series.points;
      expect(series).toMatchObject({ id: web, name: 'web-1' });
      expect(points).toHaveLength(96);
      expect(points.at(-1)).toEqual({ t: current, cpu: 50, memory: 25 });
      expect(points.at(-2)).toMatchObject({ cpu: 100, memory: 100 });
      expect(points.at(-3)).toMatchObject({ cpu: null, memory: null });
      expect(points[0]).toMatchObject({ cpu: 25, memory: 25 });
      expect(points.filter((p) => p.cpu !== null)).toHaveLength(3);
      // Consecutive, on the quarter hours.
      points.forEach((p, n) => {
        expect(p.t.getTime() % (15 * 60_000)).toBe(0);
        if (n > 0)
          expect(p.t.getTime() - points[n - 1].t.getTime()).toBe(15 * 60_000);
      });
    });

    it('rounds to a tenth, and leaves CPU out when the CPU count is unknown', async () => {
      const web = await server('web-1');
      await sql(
        `INSERT INTO metrics (server_id, at, load1, memory_used, memory_total, disk_used, disk_total, cpu_count)
         VALUES ($1, ${CURRENT}, 1, 1000, 3000, 1, 10, 3),
                ($1, ${CURRENT} - interval '1 minute', 2, 1, 2, 1, 10, 0),
                ($1, ${CURRENT} - interval '16 minutes', NULL, 1, 4, 1, 10, 4)`,
        [web],
      );
      const [series] = await overview.serverSeries(teamId);
      expect(series.points.at(-1)).toMatchObject({ cpu: 33.3, memory: 33.3 });
      expect(series.points.at(-2)).toMatchObject({ cpu: null, memory: 50 });
      expect(series.points.at(-3)).toMatchObject({ cpu: null, memory: 25 });
    });

    it("lists servers with a reading in 24 hours, in the order they were added, never another team's or an instance's", async () => {
      const second = await server('b-second', teamId, 10);
      const first = await server('z-first', teamId, 20);
      const quiet = await server('quiet', teamId, 30);
      const theirs = await server('theirs', otherTeamId, 40);
      await reading(second, CURRENT, 1, 4, 4);
      await reading(first, CURRENT, 2, 4, 2);
      await reading(quiet, `now() - interval '25 hours'`, 2, 4, 2);
      await reading(theirs, CURRENT, 4, 4, 8);
      // An instance's reading has no load: it never counts for its server.
      await instance(first, 'shop0001');
      await sql(
        `INSERT INTO metrics (server_id, instance_id, at, memory_used) VALUES ($1, 'shop0001', ${CURRENT}, 7999)`,
        [first],
      );

      const series = await overview.serverSeries(teamId);
      expect(series.map((s) => s.name)).toEqual(['z-first', 'b-second']);
      expect(series[0].points.at(-1)).toMatchObject({ cpu: 50, memory: 25 });
    });
  });

  it('counts the updates that ended each UTC day, for 14 days, today last', async () => {
    const web = await server('web-1');
    const shop = await instance(web, 'shop0001', { database: false });
    const today = `date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
    await update(shop, web, 'success', `${today} + interval '1 second'`);
    await update(shop, web, 'failed', `${today} + interval '2 seconds'`);
    await update(shop, web, 'failed', `${today} - interval '1 second'`);
    await update(shop, web, 'success', `${today} - interval '13 days'`);
    await update(
      shop,
      web,
      'success',
      `${today} - interval '13 days' - interval '1 second'`,
    );
    await update(shop, web, 'queued', `${today} + interval '3 seconds'`);
    await update(shop, web, 'running', `${today} + interval '4 seconds'`);
    const theirs = await server('theirs', otherTeamId);
    const other = await instance(theirs, 'other001', { database: false });
    await update(other, theirs, 'failed', `${today} + interval '1 second'`);

    const days = await overview.updatesPerDay(teamId);
    const [{ day }] = await sql(
      `SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day`,
    );
    expect(days).toHaveLength(14);
    expect(days.at(-1)).toEqual({ day, succeeded: 1, failed: 1 });
    expect(days.at(-2)).toMatchObject({ succeeded: 0, failed: 1 });
    expect(days[0]).toMatchObject({ succeeded: 1, failed: 0 });
    expect(days.slice(1, -2).every((d) => d.succeeded + d.failed === 0)).toBe(
      true,
    );
    const dates = days.map((d) => Date.parse(`${d.day}T00:00:00Z`));
    dates.forEach((d, n) => n && expect(d - dates[n - 1]).toBe(86_400_000));
  });

  it('marks a production instance overdue 26 hours after its last successful backup, or its creation', async () => {
    const web = await server('web-1');
    const fresh = await instance(web, 'fresh001'); // backed up 25 h 59 min ago
    await backup(fresh, 'success', 26 * 60 - 1);
    const late = await instance(web, 'late0001'); // 26 h 1 min ago, then a failure
    await backup(late, 'success', 26 * 60 + 1);
    await backup(late, 'failed', 5);
    await instance(web, 'never001', { createdHoursAgo: 27 }); // no backup, created 27 h ago
    await instance(web, 'young001', { createdHoursAgo: 2 }); // no backup, created 2 h ago
    await instance(web, 'nodb0001', { database: false }); // nothing to back up yet
    await instance(web, 'plain001', { production: false });

    const { attention, attentionTotal } = await overview.attention(teamId);
    expect(attention.map((a) => [a.kind, a.instanceId])).toEqual([
      ['backup.overdue', 'late0001'],
      ['backup.overdue', 'never001'],
    ]);
    expect(attentionTotal).toBe(2);
    // Due since the 26th hour: a minute ago, and an hour ago.
    const ago = attention.map((a) =>
      Math.round((Date.now() - a.since.getTime()) / 60_000),
    );
    expect(ago).toEqual([1, 60]);

    const { backups } = await overview.tiles(teamId);
    expect(backups).toEqual({ backedUp: 1, total: 5, overdue: 2 });
  });

  it('counts updates of the last 7 days, and alerts open or raised in the last 24 hours', async () => {
    const web = await server('web-1');
    const shop = await instance(web, 'shop0001', { database: false });
    await update(shop, web, 'failed', `now() - interval '6 days 23 hours'`);
    await update(shop, web, 'success', `now() - interval '1 hour'`);
    await update(shop, web, 'queued', `now()`);
    await update(shop, web, 'failed', `now() - interval '7 days 1 hour'`);
    const alert = (opened: string, resolved: string | null) =>
      sql(
        `INSERT INTO alerts (server_id, kind, opened_at, resolved_at) VALUES ($1, 'disk', ${opened}, ${resolved ?? 'NULL'})`,
        [web],
      );
    await alert(`now() - interval '3 days'`, null); // open
    await alert(`now() - interval '2 hours'`, 'now()'); // raised today, resolved
    await alert(`now() - interval '25 hours'`, 'now()'); // neither

    const tiles = await overview.tiles(teamId);
    expect(tiles.updates).toEqual({ total: 3, failed: 1 });
    expect(tiles.alerts).toEqual({ open: 1, raised: 1 });
  });
});
