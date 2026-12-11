import request from 'supertest';
import { AlertsService } from '../src/modules/monitoring/alerts.service.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Destinations and their deliveries are in destinations.e2e-spec.ts.
const password = 'a long enough password';

describe('metrics, alerts and notifications', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let alerts: AlertsService;
  let owner: string;
  let outsider: string;
  let teamId: string;
  let otherTeamId: string;
  let serverId: string;
  let runId: string;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const list = async (cookie = owner) =>
    (await request(ctx.http).get(team('/notifications')).set('Cookie', cookie))
      .body;
  const reading = (minutesAgo: number, diskShare: number, extra = '') =>
    ctx.dataSource.query(
      `INSERT INTO metrics (server_id, instance_id, at, load1, memory_used, memory_total, disk_used, disk_total${extra ? ', cpu_seconds' : ''})
       VALUES ($1, NULL, now() - make_interval(mins => $2), 0.5, 100, 1000, $3, 1000${extra ? `, ${extra}` : ''})`,
      [serverId, minutesAgo, Math.round(diskShare * 1000)],
    );

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    alerts = ctx.app.get(AlertsService);
    owner = sessionCookie(
      await request(ctx.http).post('/setup').send({
        name: 'Owner',
        email: 'owner@example.test',
        password,
        token: SETUP_TOKEN,
      }),
    );
    teamId = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Ops' })
    ).body.id;
    const other = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Other' })
    ).body.id;
    otherTeamId = other;
    const { token } = (
      await request(ctx.http)
        .post(`/teams/${other}/invites`)
        .set('Cookie', owner)
        .send({ role: 'owner' })
    ).body;
    outsider = sessionCookie(
      await request(ctx.http)
        .post(`/invites/${token}/accept`)
        .send({ name: 'O', email: 'o@example.test', password }),
    );
    serverId = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'box.example.test', user: 'ubuntu' })
    ).body.id;
    [{ id: runId }] = await ctx.dataSource.query(
      `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'failed') RETURNING id`,
      [serverId],
    );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('averages server metrics into buckets for each range', async () => {
    for (let m = 0; m < 30; m++) await reading(m, 0.5);
    await reading(60 * 30, 0.5); // 30 hours ago: only in the 7-day range
    const hour = await request(ctx.http)
      .get(team(`/servers/${serverId}/metrics?range=1h`))
      .set('Cookie', owner)
      .expect(200);
    expect(hour.body.length).toBeGreaterThan(1);
    expect(hour.body.length).toBeLessThanOrEqual(120);
    expect(hour.body[0]).toMatchObject({
      load1: 0.5,
      memoryUsed: 100,
      memoryTotal: 1000,
      diskTotal: 1000,
    });
    const week = await request(ctx.http)
      .get(team(`/servers/${serverId}/metrics?range=7d`))
      .set('Cookie', owner)
      .expect(200);
    const day = await request(ctx.http)
      .get(team(`/servers/${serverId}/metrics?range=24h`))
      .set('Cookie', owner)
      .expect(200);
    expect(new Date(week.body[0].t).getTime()).toBeLessThan(
      Date.now() - 24 * 3600_000,
    );
    expect(new Date(day.body[0].t).getTime()).toBeGreaterThan(
      Date.now() - 24 * 3600_000 - 3600_000,
    );
    await request(ctx.http)
      .get(`/teams/${teamId}/servers/${serverId}/metrics`)
      .set('Cookie', outsider)
      .expect(404);
  });

  it('notifies once per failed run, and once per open server alert', async () => {
    await ctx.dataSource.query('DELETE FROM notifications');
    await alerts.runFailed(runId);
    await alerts.runFailed(runId); // another failure: notified again
    await alerts.reachability(serverId, false);
    await alerts.reachability(serverId, false); // still unreachable: no repeat
    const { items, unread } = await list();
    expect(items.map((n: { kind: string }) => n.kind).sort()).toEqual([
      'bootstrap_failed',
      'bootstrap_failed',
      'server_unreachable',
    ]);
    expect(unread).toBe(3);
    expect(
      items.find((n: { kind: string }) => n.kind === 'bootstrap_failed')
        .message,
    ).toBe('Bootstrap of server Box failed');

    await alerts.reachability(serverId, true);
    expect((await list()).items[0]).toMatchObject({
      kind: 'unreachable_resolved',
      severity: 'resolved',
    });
  });

  it('opens one disk alert after three high readings, and resolves it once', async () => {
    await ctx.dataSource.query('DELETE FROM notifications');
    await ctx.dataSource.query('DELETE FROM metrics');
    await reading(3, 0.95);
    await reading(2, 0.95);
    await alerts.evaluateUsage(serverId);
    expect((await list()).items).toHaveLength(0); // only two readings so far
    await reading(1, 0.95);
    await alerts.evaluateUsage(serverId);
    await alerts.evaluateUsage(serverId);
    expect((await list()).items.map((n: { kind: string }) => n.kind)).toEqual([
      'disk_high',
    ]);
    await reading(0, 0.5);
    await alerts.evaluateUsage(serverId);
    await alerts.evaluateUsage(serverId);
    expect((await list()).items.map((n: { kind: string }) => n.kind)).toEqual([
      'disk_resolved',
      'disk_high',
    ]);
  });

  it('keeps notifications within the team, and tracks reads per user', async () => {
    const theirs = await request(ctx.http)
      .get(`/teams/${otherTeamId}/notifications`)
      .set('Cookie', outsider)
      .expect(200);
    expect(theirs.body).toEqual({ items: [], unread: 0 });
    await request(ctx.http)
      .get(`/teams/${teamId}/notifications`)
      .set('Cookie', outsider)
      .expect(404);
    const { items } = await list();
    await request(ctx.http)
      .post(team(`/notifications/${items[0].id}/read`))
      .set('Cookie', owner)
      .expect(204);
    expect((await list()).unread).toBe(items.length - 1);
    await request(ctx.http)
      .post(team('/notifications/read-all'))
      .set('Cookie', owner)
      .expect(204);
    expect((await list()).unread).toBe(0);
  });
});
