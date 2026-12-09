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
  let project: { id: string; webhookSecret: string };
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
      branch: string | null;
      instanceId: string | null;
      relatedInstanceId: string | null;
      projectId: string | null;
      serverId: string | null;
      message: string;
      link: string | null;
      actor: { id: string; name: string } | null;
    }[];
  const build = (branch: string) =>
    request(ctx.http)
      .post(team(`/projects/${project.id}/branches/${branch}/builds`))
      .set('Cookie', owner)
      .expect(202);
  const instanceOf = async (branch: string) =>
    (
      (
        await request(ctx.http)
          .get(team(`/projects/${project.id}`))
          .set('Cookie', owner)
      ).body.branches as { name: string; instance: { id: string } }[]
    ).find((b) => b.name === branch)!.instance.id;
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
    project = (
      await request(ctx.http)
        .post(team('/projects'))
        .set('Cookie', owner)
        .send({
          name: 'Shop',
          gitUrl: 'git@example.test:acme/shop.git',
          odooVersion: '17.0',
          serverId,
        })
        .expect(201)
    ).body;
  });

  afterEach(async () => {
    await Promise.all(streams.splice(0).map((s) => s.close()));
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('records activity on queueing a build and lists it newest first', async () => {
    const main = (await build('main')).body;
    await build('dev');
    const raw = JSON.stringify({
      ref: 'refs/heads/main',
      after: sha('a'),
      head_commit: { message: 'Fix the invoice totals\n\nDetails' },
    });
    await request(ctx.http)
      .post(`/webhooks/git/${project.id}`)
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', 'push')
      .set(
        'X-Hub-Signature-256',
        `sha256=${createHmac('sha256', project.webhookSecret).update(raw).digest('hex')}`,
      )
      .send(raw)
      .expect(204);

    const rows = (await feed()).filter((r) => r.kind === 'build.queued');
    expect(rows.map((r) => r.branch)).toEqual(['main', 'dev', 'main']);
    expect(Number(rows[0].id)).toBeGreaterThan(Number(rows[1].id));
    // A push has no actor and names the commit; a click names who clicked.
    expect(rows[0]).toMatchObject({
      actor: null,
      projectId: project.id,
      serverId,
      instanceId: await instanceOf('main'),
    });
    expect(rows[0].message).toContain('Fix the invoice totals');
    expect(rows[0].message).toContain('aaaaaaa');
    expect(rows[2]).toMatchObject({
      actor: { id: ownerId, name: 'Owner' },
      link: `/teams/${teamId}/projects/${project.id}/builds/${main.id}`,
    });
    expect(rows[2].message).toBe('Build of main on Shop queued');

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
    const main = await instanceOf('main');
    const dev = await instanceOf('dev');
    await alerts.reachability(serverId, false);
    const copied = await activity.record({
      teamId,
      kind: 'build.succeeded',
      message: 'Build of dev on Shop succeeded, copying main',
      projectId: project.id,
      branch: 'dev',
      instanceId: dev,
      relatedInstanceId: main,
      serverId,
    });
    // Another team's row naming the same instance id never shows.
    await activity.record({
      teamId: otherTeamId,
      kind: 'build.succeeded',
      message: 'Elsewhere',
      instanceId: main,
    });

    const rows = await feed(`?instanceId=${main}`);
    const kinds = rows.map((r) => `${r.kind}:${r.branch ?? '-'}`);
    expect(kinds).toContain('server.unreachable:-');
    expect(rows.map((r) => r.id)).toContain(copied.id);
    expect(
      rows.some((r) => r.kind === 'build.queued' && r.branch === 'main'),
    ).toBe(true);
    expect(
      rows.some((r) => r.instanceId === dev && r.relatedInstanceId !== main),
    ).toBe(false);
    expect(rows.some((r) => r.message === 'Elsewhere')).toBe(false);
    for (const r of rows)
      expect(
        r.instanceId === main ||
          r.relatedInstanceId === main ||
          (r.serverId === serverId &&
            r.instanceId === null &&
            r.projectId === null),
      ).toBe(true);

    // The project's feed: its rows and its server's, not other projects'.
    const projectRows = await feed(`?projectId=${project.id}`);
    expect(projectRows.map((r) => r.kind)).toContain('server.unreachable');
    expect(projectRows.map((r) => r.id)).toContain(copied.id);
    expect(projectRows.some((r) => r.kind.startsWith('member.'))).toBe(false);
    await request(ctx.http)
      .get(team('/activity?projectId=not-a-uuid'))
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

    // Team A: a build, an alert (with its notification signal), a change.
    await build('main');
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
    expect(theirs.text()).not.toContain(project.id);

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
      kind: 'stage.changed',
      message: 'Seen',
    });
    expect((await first.activity((d) => d.id === seen.id)).id).toBe(seen.id);
    await first.close();

    const missed = [];
    for (const message of ['Missed 1', 'Missed 2', 'Missed 3'])
      missed.push(
        (await activity.record({ teamId, kind: 'stage.changed', message })).id,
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
      kind: 'stage.changed',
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
         SELECT $1, 'stage.changed', 'Bulk ' || n FROM generate_series(1, $2::int) n`,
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
      kind: 'stage.changed',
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
    const queued = (await build('main')).body;
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'failed', log = 'TASK [odoo : Install]\nSECRET-LOG token=hunter2' WHERE id = $1`,
      [queued.runId],
    );
    await alerts.runFailed(queued.runId);
    await activity.changed(teamId, {
      kind: 'build',
      id: queued.id,
      projectId: project.id,
    });

    await watching.activity(
      (d) => d.kind === 'build.queued' && d.branch === 'main',
    );
    await watching.waitFor(() =>
      watching.frames.some(
        (f) => f.event === 'changed' && f.data.kind === 'build',
      ),
    );
    expect(
      watching.frames.find(
        (f) => f.event === 'changed' && f.data.kind === 'build',
      ),
    ).toEqual({
      event: 'changed',
      data: { kind: 'build', id: queued.id, projectId: project.id },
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

  it('records stage changes, removals, backups, restores, bootstraps and members', async () => {
    const main = await instanceOf('main');
    const dev = await instanceOf('dev');
    const latest = async () => (await feed('?limit=1'))[0];

    await request(ctx.http)
      .patch(team(`/projects/${project.id}/branches/main`))
      .set('Cookie', owner)
      .send({ stage: 'production' })
      .expect(200);
    expect(await latest()).toMatchObject({
      kind: 'stage.changed',
      branch: 'main',
      instanceId: main,
      actor: { id: ownerId },
    });

    // Backups: the storage and a running instance, set up directly.
    await ctx.dataSource.query(
      `INSERT INTO backup_storages (team_id, endpoint, region, bucket, access_key, secret_key)
       VALUES ($1, 'http://s3.invalid', 'us-east-1', 'b', 'k', 'not-used')`,
      [teamId],
    );
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'running' WHERE id IN ($1, $2)`,
      [main, dev],
    );
    const backup = (
      await request(ctx.http)
        .post(team(`/projects/${project.id}/branches/main/backups`))
        .set('Cookie', owner)
        .expect(202)
    ).body;
    expect(await latest()).toMatchObject({
      kind: 'backup.queued',
      instanceId: main,
      actor: { id: ownerId },
    });
    await ctx.dataSource.query(
      `UPDATE backups SET status = 'success' WHERE id = $1`,
      [backup.id],
    );
    const devHost = (
      await ctx.dataSource.query(
        'SELECT hostname FROM instances WHERE id = $1',
        [dev],
      )
    )[0].hostname;
    await request(ctx.http)
      .post(team(`/backups/${backup.id}/restore`))
      .set('Cookie', owner)
      .send({ instanceId: dev, confirm: devHost })
      .expect(202);
    // The restore names production, whose backup it is, as related.
    expect(await latest()).toMatchObject({
      kind: 'restore.queued',
      instanceId: dev,
      relatedInstanceId: main,
    });
    expect((await feed(`?instanceId=${main}`))[0].kind).toBe('restore.queued');

    // A scheduled backup (the engine's schedule) has no actor.
    await ctx.app
      .get(BackupsService)
      .backUp(teamId, project.id, 'dev', null, 'scheduled');
    expect(await latest()).toMatchObject({
      kind: 'backup.queued',
      actor: null,
    });

    await request(ctx.http)
      .delete(team(`/projects/${project.id}/branches/dev`))
      .set('Cookie', owner)
      .expect(202);
    expect(await latest()).toMatchObject({
      kind: 'instance.removal_queued',
      branch: 'dev',
      instanceId: dev,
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
      projectId: null,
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
      kind: 'stage.changed',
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
