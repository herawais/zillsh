import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { ActivityService } from '../src/modules/activity/activity.service.js';
import { BackupsService } from '../src/modules/backups/backups.service.js';
import { AlertsService } from '../src/modules/monitoring/alerts.service.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests (test-env.ts): queued jobs stay queued, and the
// engine's outcomes are recorded here by calling ActivityService directly.
// Event streams re-check membership every second (ACTIVITY_RECHECK_MS).
const password = 'a long enough password';
const sha = (c: string) => c.repeat(40);

interface Frame {
  id?: string;
  event: string;
  data: Record<string, unknown>;
}

type App = Awaited<ReturnType<typeof createTestApp>>;

async function listen(app: App) {
  const server = app.http as Server;
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Opens an event stream with fetch and collects its frames as they arrive. */
async function openStream(
  base: string,
  teamId: string,
  cookie: string,
  headers: Record<string, string> = {},
  query = '',
) {
  const abort = new AbortController();
  const res = await fetch(`${base}/teams/${teamId}/events${query}`, {
    headers: { Cookie: cookie, ...headers },
    signal: abort.signal,
  });
  const frames: Frame[] = [];
  let text = '';
  let ended = false;
  const reading = (async () => {
    if (res.status !== 200 || !res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let rest = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        text += chunk;
        rest += chunk;
        let at: number;
        while ((at = rest.indexOf('\n\n')) >= 0) {
          const block = rest.slice(0, at);
          rest = rest.slice(at + 2);
          const frame: Partial<Frame> = {};
          for (const line of block.split('\n')) {
            if (line.startsWith('id: ')) frame.id = line.slice(4);
            else if (line.startsWith('event: ')) frame.event = line.slice(7);
            else if (line.startsWith('data: '))
              frame.data = JSON.parse(line.slice(6));
          }
          if (frame.event) frames.push(frame as Frame);
        }
      }
    } catch {
      // aborted by close()
    } finally {
      ended = true;
    }
  })();
  const waitFor = async (check: () => boolean, ms = 5000) => {
    const until = Date.now() + ms;
    while (!check()) {
      if (Date.now() > until) throw new Error('Timed out waiting for events');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const activities = () => frames.filter((f) => f.event === 'activity');
  return {
    status: res.status,
    frames,
    activities,
    text: () => text,
    ended: () => ended,
    waitFor,
    /** Waits for an activity frame matching `match`, and returns it. */
    activity: async (match: (data: Frame['data']) => boolean, ms = 5000) => {
      await waitFor(() => activities().some((f) => match(f.data)), ms);
      return activities().find((f) => match(f.data)) as Frame;
    },
    close: async () => {
      abort.abort();
      await reading;
    },
  };
}
type Stream = Awaited<ReturnType<typeof openStream>>;

describe('activity log and live events', { timeout: 30_000 }, () => {
  let ctx: App;
  let base: string;
  let queue: Queue;
  let activity: ActivityService;
  let alerts: AlertsService;
  let owner: string;
  let ownerId: string;
  let developer: string;
  let developerId: string;
  let stranger: string;
  let teamId: string;
  let otherTeamId: string;
  let serverId: string;
  // shop and web: instances with a database; shop has one repository.
  let shop: string;
  let web: string;
  let repository: { id: string; webhookSecret: string };
  const streams: Stream[] = [];

  const team = (path: string, id = teamId) => `/teams/${id}${path}`;
  const stream = async (
    id: string,
    cookie: string,
    headers: Record<string, string> = {},
    query = '',
  ) => {
    const s = await openStream(base, id, cookie, headers, query);
    streams.push(s);
    return s;
  };
  const feed = async (query = '', id = teamId, cookie = owner) =>
    (
      await request(ctx.http)
        .get(team(`/activity${query}`, id))
        .set('Cookie', cookie)
        .expect(200)
    ).body as {
      id: string;
      kind: string;
      instanceId: string | null;
      relatedInstanceId: string | null;
      serverId: string | null;
      message: string;
      link: string | null;
      actor: { id: string; name: string } | null;
    }[];
  const updateNow = (instanceId = shop) =>
    request(ctx.http)
      .post(team(`/instances/${instanceId}/updates`))
      .set('Cookie', owner)
      .send({})
      .expect(202);
  const join = async (id: string, role: string, email: string) => {
    const { token } = (
      await request(ctx.http)
        .post(team('/invites', id))
        .set('Cookie', owner)
        .send({ role })
    ).body;
    const res = await request(ctx.http)
      .post(`/invites/${token}/accept`)
      .send({ name: email, email, password })
      .expect(200);
    return sessionCookie(res);
  };
  const userId = async (cookie: string) =>
    (await request(ctx.http).get('/auth/me').set('Cookie', cookie)).body.id;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    base = await listen(ctx);
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await queue.obliterate({ force: true });
    activity = ctx.app.get(ActivityService);
    alerts = ctx.app.get(AlertsService);

    owner = sessionCookie(
      await request(ctx.http).post('/setup').send({
        name: 'Owner',
        email: 'owner@example.test',
        password,
        token: SETUP_TOKEN,
      }),
    );
    ownerId = await userId(owner);
    teamId = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Acme' })
    ).body.id;
    await request(ctx.http)
      .patch(team(''))
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
    otherTeamId = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Other' })
    ).body.id;
    // The owner is in both teams; the stranger only in the other one.
    stranger = await join(otherTeamId, 'owner', 'stranger@example.test');
    developer = await join(teamId, 'developer', 'dev@example.test');
    developerId = await userId(developer);
    serverId = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'box.example.test', user: 'ubuntu' })
    ).body.id;
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'ready' WHERE id = $1`,
      [serverId],
    );
    const create = async (name: string) =>
      (
        await request(ctx.http)
          .post(team('/instances'))
          .set('Cookie', owner)
          .send({ name, odooVersion: '17.0', serverId })
          .expect(201)
      ).body.instance.id as string;
    shop = await create('shop');
    web = await create('web');
    repository = (
      await request(ctx.http)
        .post(team(`/instances/${shop}/repositories`))
        .set('Cookie', owner)
        .send({ url: 'git@example.test:acme/shop.git', branch: 'main' })
        .expect(201)
    ).body;
    // As if both creations succeeded.
    await ctx.dataSource.query(`UPDATE runs SET status = 'success'`);
    await ctx.dataSource.query(
      `UPDATE instances i SET status = 'running', current_update_id =
         (SELECT id FROM updates WHERE instance_id = i.id)`,
    );
  });

  afterEach(async () => {
    await Promise.all(streams.splice(0).map((s) => s.close()));
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('records activity on queueing an update and lists it newest first', async () => {
    const manual = (await updateNow()).body.update;
    const raw = JSON.stringify({
      ref: 'refs/heads/main',
      after: sha('a'),
      head_commit: { message: 'Fix the invoice totals\n\nDetails' },
    });
    await request(ctx.http)
      .post(`/webhooks/repositories/${repository.id}`)
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', 'push')
      .set(
        'X-Hub-Signature-256',
        `sha256=${createHmac('sha256', repository.webhookSecret).update(raw).digest('hex')}`,
      )
      .send(raw)
      .expect(200);

    const rows = (await feed()).filter((r) => r.kind === 'update.queued');
    expect(rows.map((r) => r.instanceId)).toEqual([shop, shop, web, shop]);
    expect(Number(rows[0].id)).toBeGreaterThan(Number(rows[1].id));
    // A push has no actor and names the commit; a click names who clicked.
    expect(rows[0]).toMatchObject({ actor: null, serverId, instanceId: shop });
    expect(rows[0].message).toBe(
      'Update of shop queued: push to acme/shop, Fix the invoice totals (aaaaaaa)',
    );
    expect(rows[1]).toMatchObject({
      actor: { id: ownerId, name: 'Owner' },
      link: `/teams/${teamId}/instances/${shop}/updates/${manual.id}`,
    });
    expect(rows[1].message).toBe('Update of shop queued');
    expect(rows[3].message).toBe('Creation of shop queued');
    const attached = (await feed('?kind=repository'))[0];
    expect(attached).toMatchObject({
      kind: 'repository.attached',
      instanceId: shop,
      actor: { id: ownerId },
    });

    // Every member reads it; paging goes by id; others get 404.
    expect(await feed('?limit=1', teamId, developer)).toHaveLength(1);
    const older = await feed(`?before=${rows[0].id}&limit=100`);
    expect(older.map((r) => r.id)).not.toContain(rows[0].id);
    expect(older.map((r) => r.id)).toContain(rows[1].id);
    await request(ctx.http)
      .get(team('/activity?limit=101'))
      .set('Cookie', owner)
      .expect(400);
    await request(ctx.http)
      .get(team('/activity?before=abc'))
      .set('Cookie', owner)
      .expect(400);
    await request(ctx.http)
      .get(team('/activity'))
      .set('Cookie', stranger)
      .expect(404);
  });

  it("the instance feed includes rows naming it as related, and its server's alerts, but not another instance's", async () => {
    await alerts.reachability(serverId, false);
    const copied = await activity.record({
      teamId,
      kind: 'update.succeeded',
      message: 'Copy of shop into web succeeded',
      instanceId: web,
      relatedInstanceId: shop,
      serverId,
    });
    // Another team's row naming the same instance id never shows.
    await activity.record({
      teamId: otherTeamId,
      kind: 'update.succeeded',
      message: 'Elsewhere',
      instanceId: shop,
    });

    const rows = await feed(`?instanceId=${shop}`);
    expect(rows.map((r) => r.kind)).toContain('server.unreachable');
    expect(rows.map((r) => r.id)).toContain(copied.id);
    expect(
      rows.some((r) => r.kind === 'update.queued' && r.instanceId === shop),
    ).toBe(true);
    expect(
      rows.some((r) => r.instanceId === web && r.relatedInstanceId !== shop),
    ).toBe(false);
    expect(rows.some((r) => r.message === 'Elsewhere')).toBe(false);
    for (const r of rows)
      expect(
        r.instanceId === shop ||
          r.relatedInstanceId === shop ||
          (r.serverId === serverId && r.instanceId === null),
      ).toBe(true);

    // A kind's group filters too.
    const updates = await feed(`?instanceId=${shop}&kind=update`);
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.every((r) => r.kind.startsWith('update.'))).toBe(true);
    await request(ctx.http)
      .get(team('/activity?instanceId=not-an-id'))
      .set('Cookie', owner)
      .expect(400);
  });

  it("a stream never carries another team's events", async () => {
    const mine = await stream(teamId, owner);
    const theirs = await stream(otherTeamId, stranger);
    expect(mine.status).toBe(200);
    await mine.waitFor(() => mine.frames.some((f) => f.event === 'ready'));
    await theirs.waitFor(() => theirs.frames.some((f) => f.event === 'ready'));
    expect((await stream(teamId, stranger)).status).toBe(404);

    // Team A: an update, an alert (with its notification signal), a change.
    await updateNow();
    await alerts.reachability(serverId, true);
    await activity.changed(teamId, { kind: 'instance', id: 'abcdefgh' });
    await mine.activity((d) => d.kind === 'server.recovered');
    await mine.waitFor(() =>
      mine.frames.some(
        (f) => f.event === 'changed' && f.data.kind === 'instance',
      ),
    );
    expect(
      mine.frames.some(
        (f) => f.event === 'changed' && f.data.kind === 'notification',
      ),
    ).toBe(true);

    // Redis keeps order: once B's marker arrives, anything of A's would have too.
    await activity.record({
      teamId: otherTeamId,
      kind: 'member.joined',
      message: 'B marker',
    });
    await theirs.activity((d) => d.message === 'B marker');
    expect(theirs.activities()).toHaveLength(1);
    expect(theirs.frames.filter((f) => f.event === 'changed')).toEqual([]);
    expect(theirs.text()).not.toContain(shop);

    await activity.record({
      teamId,
      kind: 'member.joined',
      message: 'A marker',
    });
    await mine.activity((d) => d.message === 'A marker');
    expect(mine.text()).not.toContain('B marker');

    // Replay stays inside the team too.
    const replay = await stream(otherTeamId, stranger, {
      'Last-Event-ID': '0',
    });
    const otherIds = (await feed('?limit=100', otherTeamId, stranger)).map(
      (r) => r.id,
    );
    await replay.waitFor(() => replay.activities().length === otherIds.length);
    expect(replay.activities().map((f) => f.id)).toEqual(
      [...otherIds].reverse(),
    );
  });

  it('reconnecting with Last-Event-ID replays exactly the missed rows, in order', async () => {
    const first = await stream(teamId, owner);
    await first.waitFor(() => first.frames.some((f) => f.event === 'ready'));
    const seen = await activity.record({
      teamId,
      kind: 'instance.production_changed',
      message: 'Seen',
    });
    expect((await first.activity((d) => d.id === seen.id)).id).toBe(seen.id);
    await first.close();

    const missed = [];
    for (const message of ['Missed 1', 'Missed 2', 'Missed 3'])
      missed.push(
        (
          await activity.record({
            teamId,
            kind: 'instance.production_changed',
            message,
          })
        ).id,
      );

    const again = await stream(teamId, owner, { 'Last-Event-ID': seen.id });
    await again.waitFor(() => again.activities().length >= 3);
    expect(again.activities().map((f) => f.id)).toEqual(missed);
    expect(again.activities().map((f) => f.data.message)).toEqual([
      'Missed 1',
      'Missed 2',
      'Missed 3',
    ]);
    expect(again.frames.some((f) => f.event === 'ready')).toBe(false);

    // Then live, without repeats.
    const live = await activity.record({
      teamId,
      kind: 'instance.production_changed',
      message: 'Live',
    });
    await again.activity((d) => d.id === live.id);
    expect(again.activities().map((f) => f.id)).toEqual([...missed, live.id]);

    // ?after= does the same for a fresh EventSource.
    const fresh = await stream(teamId, owner, {}, `?after=${missed[1]}`);
    await fresh.waitFor(() => fresh.activities().length >= 2);
    expect(fresh.activities().map((f) => f.id)).toEqual([missed[2], live.id]);
    expect(
      (await stream(teamId, owner, { 'Last-Event-ID': 'nope' })).status,
    ).toBe(400);
  });

  it('more than 500 missed rows send reset', async () => {
    const [{ id: last }] = await feed('?limit=1');
    const bulk = (count: number) =>
      ctx.dataSource.query(
        `INSERT INTO activities (team_id, kind, message)
         SELECT $1, 'instance.production_changed', 'Bulk ' || n FROM generate_series(1, $2::int) n`,
        [teamId, count],
      );

    await bulk(500);
    const exactly = await stream(teamId, owner, { 'Last-Event-ID': last });
    await exactly.waitFor(() => exactly.activities().length === 500);
    const ids = exactly.activities().map((f) => Number(f.id));
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(exactly.frames.some((f) => f.event === 'reset')).toBe(false);
    await exactly.close();

    await bulk(1);
    const [{ id: head }] = await feed('?limit=1');
    const reset = await stream(teamId, owner, { 'Last-Event-ID': last });
    await reset.waitFor(() => reset.frames.length > 0);
    // reset carries the newest id, so the next reconnect replays from there.
    expect(reset.frames[0]).toEqual({ id: head, event: 'reset', data: {} });
    const live = await activity.record({
      teamId,
      kind: 'instance.production_changed',
      message: 'After reset',
    });
    await reset.activity((d) => d.id === live.id);
    expect(reset.activities()).toHaveLength(1);
  });

  it("a removed member's stream closes within 5 s", async () => {
    // Without a signal: the periodic re-check (every second in tests).
    const quiet = await stream(teamId, developer);
    await quiet.waitFor(() => quiet.frames.some((f) => f.event === 'ready'));
    // A DELETE answers [rows, count].
    const [[membership]] = await ctx.dataSource.query(
      'DELETE FROM memberships WHERE team_id = $1 AND user_id = $2 RETURNING *',
      [teamId, developerId],
    );
    let started = Date.now();
    await quiet.waitFor(() => quiet.ended(), 5000);
    expect(Date.now() - started).toBeLessThan(5000);
    await ctx.dataSource.query(
      'INSERT INTO memberships (id, team_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [membership.id, teamId, developerId, membership.role],
    );

    // Removed through the API, with the production re-check (60 s): the
    // member signal closes it at once, on another API process too.
    const previous = process.env.ACTIVITY_RECHECK_MS;
    process.env.ACTIVITY_RECHECK_MS = '60000';
    const second = await createTestApp();
    process.env.ACTIVITY_RECHECK_MS = previous;
    try {
      const watched = await openStream(await listen(second), teamId, developer);
      streams.push(watched);
      await watched.waitFor(() =>
        watched.frames.some((f) => f.event === 'ready'),
      );
      started = Date.now();
      await request(ctx.http)
        .delete(team(`/members/${developerId}`))
        .set('Cookie', owner)
        .expect(204);
      await watched.waitFor(() => watched.ended(), 5000);
      expect(Date.now() - started).toBeLessThan(5000);
    } finally {
      await Promise.all(streams.splice(0).map((s) => s.close()));
      await second.app.close();
    }
    expect((await stream(teamId, developer)).status).toBe(404);
    expect((await feed('?limit=5'))[0]).toMatchObject({
      kind: 'member.removed',
      actor: { id: ownerId, name: 'Owner' },
    });
  });

  it('the 11th stream of one user gets 429', async () => {
    const open: Stream[] = [];
    for (let i = 0; i < 10; i++) open.push(await stream(teamId, owner));
    expect(open.map((s) => s.status)).toEqual(Array(10).fill(200));
    expect((await stream(otherTeamId, owner)).status).toBe(429);
    // The cap is per user: someone else still connects.
    expect((await stream(otherTeamId, stranger)).status).toBe(200);

    // Closing one frees its place.
    await open[0].close();
    let status = 0;
    for (let i = 0; i < 50 && status !== 200; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      status = (await stream(teamId, owner)).status;
    }
    expect(status).toBe(200);
  });

  it('events carry no log text', async () => {
    const watching = await stream(teamId, owner);
    await watching.waitFor(() =>
      watching.frames.some((f) => f.event === 'ready'),
    );
    const queued = (await updateNow()).body.update;
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'failed', log = 'TASK [odoo : Install]\nSECRET-LOG token=hunter2' WHERE id = $1`,
      [queued.runId],
    );
    await alerts.runFailed(queued.runId);
    await activity.changed(teamId, {
      kind: 'update',
      id: queued.id,
      instanceId: shop,
    });

    await watching.activity(
      (d) => d.kind === 'update.queued' && d.instanceId === shop,
    );
    await watching.waitFor(() =>
      watching.frames.some(
        (f) => f.event === 'changed' && f.data.kind === 'update',
      ),
    );
    expect(
      watching.frames.find(
        (f) => f.event === 'changed' && f.data.kind === 'update',
      ),
    ).toEqual({
      event: 'changed',
      data: { kind: 'update', id: queued.id, instanceId: shop },
    });
    expect(
      watching.frames.some(
        (f) => f.event === 'changed' && f.data.kind === 'notification',
      ),
    ).toBe(true);
    expect(watching.text()).not.toContain('SECRET-LOG');
    expect(watching.text()).not.toContain('hunter2');
    expect(JSON.stringify(await feed('?limit=100'))).not.toContain(
      'SECRET-LOG',
    );
  });

  it('records production changes, removals, backups, restores, bootstraps and members', async () => {
    const latest = async () => (await feed('?limit=1'))[0];

    await request(ctx.http)
      .patch(team(`/instances/${shop}`))
      .set('Cookie', owner)
      .send({ production: true })
      .expect(200);
    expect(await latest()).toMatchObject({
      kind: 'instance.production_changed',
      message: 'Production switched on for shop',
      instanceId: shop,
      actor: { id: ownerId },
    });

    // Backups: the storage and a running instance, set up directly.
    await ctx.dataSource.query(
      `INSERT INTO backup_storages (team_id, endpoint, region, bucket, access_key, secret_key)
       VALUES ($1, 'http://s3.invalid', 'us-east-1', 'b', 'k', 'not-used')`,
      [teamId],
    );
    const backup = (
      await request(ctx.http)
        .post(team(`/instances/${shop}/backups`))
        .set('Cookie', owner)
        .expect(202)
    ).body;
    expect(await latest()).toMatchObject({
      kind: 'backup.queued',
      instanceId: shop,
      actor: { id: ownerId },
    });
    await ctx.dataSource.query(
      `UPDATE backups SET status = 'success' WHERE id = $1`,
      [backup.id],
    );
    await request(ctx.http)
      .post(team(`/backups/${backup.id}/restore`))
      .set('Cookie', owner)
      .send({ instanceId: web, confirm: 'web.zill.test' })
      .expect(202);
    // The restore names the instance whose backup it is as related.
    expect(await latest()).toMatchObject({
      kind: 'restore.queued',
      instanceId: web,
      relatedInstanceId: shop,
    });
    expect((await feed(`?instanceId=${shop}`))[0].kind).toBe('restore.queued');

    // A scheduled backup (the engine's schedule) has no actor.
    await ctx.app.get(BackupsService).backUp(teamId, shop, null, 'scheduled');
    expect(await latest()).toMatchObject({
      kind: 'backup.queued',
      instanceId: shop,
      actor: null,
    });

    await request(ctx.http)
      .delete(team(`/instances/${web}`))
      .set('Cookie', owner)
      .expect(202);
    expect(await latest()).toMatchObject({
      kind: 'instance.removal_queued',
      message: 'Removal of web queued',
      instanceId: web,
    });

    // A trusted host key, so bootstrap needs no scan, and no active runs.
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'failed' WHERE server_id = $1 AND status IN ('queued', 'running')`,
      [serverId],
    );
    await ctx.dataSource.query(
      `UPDATE servers SET host_key = split_part(public_key, ' ', 1) || ' ' || split_part(public_key, ' ', 2) WHERE id = $1`,
      [serverId],
    );
    await request(ctx.http)
      .post(team(`/servers/${serverId}/bootstrap`))
      .set('Cookie', owner)
      .send({})
      .expect(202);
    expect(await latest()).toMatchObject({
      kind: 'server.bootstrap_queued',
      serverId,
      instanceId: null,
      actor: { id: ownerId },
    });

    const watching = await stream(teamId, owner);
    await watching.waitFor(() =>
      watching.frames.some((f) => f.event === 'ready'),
    );
    await join(teamId, 'developer', 'second@example.test');
    const joined = await latest();
    expect(joined).toMatchObject({ kind: 'member.joined' });
    expect(joined.actor?.name).toBe('second@example.test');
    await watching.activity((d) => d.kind === 'member.joined');
  });

  it('prunes activity older than 90 days', async () => {
    const old = await activity.record({
      teamId,
      kind: 'instance.production_changed',
      message: 'Old',
    });
    await ctx.dataSource.query(
      `UPDATE activities SET created_at = now() - interval '91 days' WHERE id = $1`,
      [old.id],
    );
    expect(await activity.prune()).toBe(1);
    expect((await feed('?limit=100')).map((r) => r.id)).not.toContain(old.id);
  });
});
