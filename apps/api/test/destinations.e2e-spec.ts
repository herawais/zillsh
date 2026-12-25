import { getQueueToken } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { createHmac } from 'node:crypto';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { loadConfig } from '../src/config/config.js';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import {
  NOTIFICATION_DELIVER,
  type NotificationDeliverJob,
} from '../src/engine/jobs.js';
import { Destinations1796970712176 } from '../src/migrations/1796970712176-Destinations.js';
import { DomainAlerts1797106988950 } from '../src/migrations/1797106988950-DomainAlerts.js';
import { AlertsService } from '../src/modules/monitoring/alerts.service.js';
import { NotificationDelivery } from '../src/modules/monitoring/delivery.js';
import { SecretBox } from '../src/modules/secrets/secret-box.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests: queued deliveries stay queued, and are run here
// by calling NotificationDelivery as the engine's processor does.
const password = 'a long enough password';
const BELL = [
  'update_failed',
  'backup_failed',
  'restore_failed',
  'removal_failed',
  'bootstrap_failed',
  'server_problems',
];
/** The two kinds M17 added, which T-086's migration gives existing destinations. */
const M17 = ['domains_failed', 'certificate_expiring'];

describe('destinations', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let alerts: AlertsService;
  let delivery: NotificationDelivery;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let outsider: string;
  let teamId: string;
  let otherTeamId: string;
  let serverId: string;

  // A local receiver: records every request, and answers `status`.
  const received: {
    url: string;
    body: string;
    headers: IncomingHttpHeaders;
  }[] = [];
  let status = 204;
  const receiver = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      received.push({ url: req.url ?? '', body, headers: req.headers });
      res.writeHead(status).end('RESPONSE-BODY-never-stored');
    });
  });
  let base: string;

  const path = (p = '', team = teamId) => `/teams/${team}/destinations${p}`;
  const create = async (body: Record<string, unknown>, cookie = owner) =>
    (
      await request(ctx.http)
        .post(path())
        .set('Cookie', cookie)
        .send({ events: ['update_failed'], type: 'webhook', ...body })
        .expect(201)
    ).body as { id: string; secret: string | null; urlHint: string };
  const list = async (cookie = owner) =>
    (await request(ctx.http).get(path()).set('Cookie', cookie).expect(200))
      .body as Record<string, unknown>[];
  const row = async (id: string) =>
    (
      (await ctx.dataSource.query('SELECT * FROM destinations WHERE id = $1', [
        id,
      ])) as Record<string, unknown>[]
    )[0];
  const jobsOf = async (notificationId: string) =>
    (await queue.getJobs(['wait', 'delayed']))
      .filter(
        (j: Job) =>
          j.name === NOTIFICATION_DELIVER &&
          (j.data as NotificationDeliverJob).notificationId === notificationId,
      )
      .sort((a, b) =>
        (a.data as NotificationDeliverJob).destinationId.localeCompare(
          (b.data as NotificationDeliverJob).destinationId,
        ),
      );
  const bell = async (cookie = owner) =>
    (
      await request(ctx.http)
        .get(`/teams/${teamId}/notifications`)
        .set('Cookie', cookie)
        .expect(200)
    ).body as { items: { kind: string }[]; unread: number };
  const clear = async () => {
    await ctx.dataSource.query('DELETE FROM destinations');
    await ctx.dataSource.query('DELETE FROM notifications');
    await queue.obliterate({ force: true });
    received.length = 0;
    status = 204;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    alerts = ctx.app.get(AlertsService);
    delivery = ctx.app.get(NotificationDelivery);
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await queue.obliterate({ force: true });
    await new Promise<void>((resolve) =>
      receiver.listen(0, '127.0.0.1', resolve),
    );
    base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;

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
    teamId = await newTeam('Ops');
    otherTeamId = await newTeam('Other');
    admin = await join(teamId, 'admin', 'admin@example.test');
    developer = await join(teamId, 'developer', 'dev@example.test');
    outsider = await join(otherTeamId, 'owner', 'outsider@example.test');
    serverId = (
      await request(ctx.http)
        .post(`/teams/${teamId}/servers`)
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'box.example.test', user: 'ubuntu' })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    receiver.close();
    await ctx.app.close();
  });

  it('moves an existing team webhook into the list, with its secret, and it still delivers', async () => {
    const migrations = ctx.dataSource.migrations.map((m) => m.name);
    expect(migrations.slice(-14)).toEqual([
      'Destinations1796970712176',
      'Domains1797096299326',
      'DomainAlerts1797106988950',
      'InstanceSizes1797113200612',
      'BackupStorages1797252602580',
      'Integrations1797519737908',
      'LoginLinks1797529920237',
      'CloudProviders1797612000000',
      'Restores1797708666675',
      'BackupsLikeOdoo1797879184704',
      'Clusters1798003200000',
      'ClusterInstances1798020000000',
      'DatabaseNames1798100000000',
      'SubmoduleKeys1798188898981',
    ]);
    // Back to before M14: a team with a webhook, as T-038 stored it.
    for (let i = 0; i < 14; i++) await ctx.dataSource.undoLastMigration();
    const secret = 'a'.repeat(64);
    const stored = ctx.app.get(SecretBox).encrypt(secret);
    const url = `${base}/legacy/MIGRATED-PATH-1234`;
    await ctx.dataSource.query(
      'UPDATE teams SET webhook_url = $2, webhook_secret = $3 WHERE id = $1',
      [teamId, url, stored],
    );

    await ctx.dataSource.runMigrations();
    expect(await list()).toEqual([
      {
        id: expect.any(String),
        name: 'Webhook',
        type: 'webhook',
        urlHint: `${base}/…/1234`,
        events: [...BELL, ...M17], // M17's migration added its two kinds
        productionOnly: false,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastError: null,
        createdAt: expect.any(String),
      },
    ]);
    const [moved] = await ctx.dataSource.query(
      'SELECT team_id, url, secret FROM destinations',
    );
    expect(moved.team_id).toBe(teamId);
    expect(moved.url).toMatch(/^v1\./);
    expect(moved.url).not.toContain('MIGRATED-PATH');
    expect(moved.secret).toBe(stored); // the same secret, still encrypted
    expect(
      await ctx.dataSource.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'teams' AND column_name LIKE 'webhook%'`,
      ),
    ).toEqual([]);
    // Running it again changes nothing.
    const runner = ctx.dataSource.createQueryRunner();
    try {
      await new Destinations1796970712176().up(runner);
    } finally {
      await runner.release();
    }
    expect(await list()).toHaveLength(1);

    // Receivers keep verifying with the secret they have.
    await alerts.runFailed(
      (
        await ctx.dataSource.query(
          `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'failed') RETURNING id`,
          [serverId],
        )
      )[0].id,
    );
    const [notification] = await ctx.dataSource.query(
      'SELECT id FROM notifications',
    );
    const [job] = await jobsOf(notification.id);
    await delivery.deliver(job.data as NotificationDeliverJob);
    expect(received).toHaveLength(1);
    expect(received[0].url).toBe('/legacy/MIGRATED-PATH-1234');
    expect(received[0].headers['x-zill-signature']).toBe(
      `sha256=${createHmac('sha256', secret).update(received[0].body).digest('hex')}`,
    );
    expect(JSON.parse(received[0].body)).toMatchObject({
      text: 'Bootstrap of server Box failed',
      kind: 'bootstrap_failed',
      severity: 'warning',
      link: `/teams/${teamId}/servers/${serverId}`,
      url: `${loadConfig().publicUrl}/teams/${teamId}/servers/${serverId}`,
    });
    await clear();
  });

  it('gives every destination stored before M17 its two new kinds, each once, and takes them off going down', async () => {
    // T-089's InstanceSizes, T-093's BackupStorages, T-104's Integrations, T-107's LoginLinks, T-110's CloudProviders, T-121's Restores, T-124's BackupsLikeOdoo, T-132's Clusters, T-133's ClusterInstances, T-137's DatabaseNames and T-147's SubmoduleKeys come after it: each undo below takes all twelve.
    expect(ctx.dataSource.migrations.slice(-12).map((m) => m.name)).toEqual([
      'DomainAlerts1797106988950',
      'InstanceSizes1797113200612',
      'BackupStorages1797252602580',
      'Integrations1797519737908',
      'LoginLinks1797529920237',
      'CloudProviders1797612000000',
      'Restores1797708666675',
      'BackupsLikeOdoo1797879184704',
      'Clusters1798003200000',
      'ClusterInstances1798020000000',
      'DatabaseNames1798100000000',
      'SubmoduleKeys1798188898981',
    ]);
    const undoDomainAlerts = async () => {
      for (let i = 0; i < 12; i++) await ctx.dataSource.undoLastMigration();
    };
    const events = async () =>
      Object.fromEntries((await list()).map((d) => [d.name, d.events]));
    // Before T-086: one with neither kind, one with one of them, one with both.
    await undoDomainAlerts();
    await create({ name: 'Failures', url: `${base}/a` });
    await create({
      name: 'Some',
      url: `${base}/b`,
      events: ['certificate_expiring', 'update_failed'],
    });
    await create({ name: 'Domains', url: `${base}/c`, events: M17 });

    await ctx.dataSource.runMigrations();
    const after = {
      Failures: ['update_failed', ...M17],
      Some: ['certificate_expiring', 'update_failed', 'domains_failed'],
      Domains: M17,
    };
    expect(await events()).toEqual(after);
    // Running it again changes nothing.
    const runner = ctx.dataSource.createQueryRunner();
    try {
      await new DomainAlerts1797106988950().up(runner);
    } finally {
      await runner.release();
    }
    expect(await events()).toEqual(after);

    // Down takes both off, except where nothing else would be left.
    await undoDomainAlerts();
    expect(await events()).toEqual({
      Failures: ['update_failed'],
      Some: ['update_failed'],
      Domains: M17,
    });
    await ctx.dataSource.runMigrations();
    await clear();
  });

  it('lets owners add, edit, test and delete destinations, admins only see them, developers neither', async () => {
    const url = `${base}/hook/SECRET-PATH-abc?token=QUERY-SECRET-wxyz`;
    const created = await request(ctx.http)
      .post(path())
      .set('Cookie', owner)
      .send({
        name: '#deploys',
        type: 'webhook',
        url,
        events: ['update_succeeded', 'server_problems'],
      })
      .expect(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      name: '#deploys',
      type: 'webhook',
      urlHint: `${base}/…/wxyz`,
      events: ['update_succeeded', 'server_problems'],
      productionOnly: false,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastError: null,
      createdAt: expect.any(String),
      secret: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    const { id, secret } = created.body as { id: string; secret: string };
    const slack = await create({
      name: '#prod-alerts',
      type: 'slack',
      url: `${base}/slack`,
      productionOnly: true,
    });
    expect(slack.secret).toBeNull();

    // Admins see the list; nobody sees a URL or a secret again.
    for (const cookie of [owner, admin]) {
      const res = await request(ctx.http)
        .get(path())
        .set('Cookie', cookie)
        .expect(200);
      expect((res.body as { name: string }[]).map((d) => d.name)).toEqual([
        '#deploys',
        '#prod-alerts',
      ]);
      expect(res.text).not.toMatch(/SECRET-PATH|QUERY-SECRET/);
      expect(res.text).not.toContain(secret);
      expect(res.body[0]).not.toHaveProperty('url');
      expect(res.body[0]).not.toHaveProperty('secret');
    }
    await request(ctx.http).get(path()).set('Cookie', developer).expect(403);
    for (const cookie of [admin, developer]) {
      await request(ctx.http)
        .post(path())
        .set('Cookie', cookie)
        .send({ name: 'x', type: 'slack', url, events: ['update_failed'] })
        .expect(403);
      await request(ctx.http)
        .patch(path(`/${id}`))
        .set('Cookie', cookie)
        .send({ name: 'x' })
        .expect(403);
      await request(ctx.http)
        .post(path(`/${id}/test`))
        .set('Cookie', cookie)
        .expect(403);
      await request(ctx.http)
        .delete(path(`/${id}`))
        .set('Cookie', cookie)
        .expect(403);
    }

    // Edit: the name, events and switch; then the URL, which keeps the secret.
    const before = await row(id);
    const edited = await request(ctx.http)
      .patch(path(`/${id}`))
      .set('Cookie', owner)
      .send({
        name: '#deploys-eu',
        events: ['update_failed'],
        productionOnly: true,
      })
      .expect(200);
    expect(edited.body).toMatchObject({
      name: '#deploys-eu',
      events: ['update_failed'],
      productionOnly: true,
      urlHint: `${base}/…/wxyz`,
    });
    expect(edited.body).not.toHaveProperty('secret');
    const moved = await request(ctx.http)
      .patch(path(`/${id}`))
      .set('Cookie', owner)
      .send({ url: `${base}/moved/NEW-PATH-9876` })
      .expect(200);
    expect(moved.body.urlHint).toBe(`${base}/…/9876`);
    expect((await row(id)).secret).toBe(before.secret);

    // Test: sent now, signed, and recorded.
    const tested = await request(ctx.http)
      .post(path(`/${id}/test`))
      .set('Cookie', owner)
      .expect(200);
    expect(tested.body).toEqual({ ok: true, error: null });
    expect(received).toHaveLength(1);
    expect(received[0].url).toBe('/moved/NEW-PATH-9876');
    expect(JSON.parse(received[0].body)).toMatchObject({
      text: 'Test message from Zillsh for the team Ops',
      kind: 'test',
      severity: 'info',
      link: `/teams/${teamId}/settings/notifications`,
      url: `${loadConfig().publicUrl}/teams/${teamId}/settings/notifications`,
    });
    expect(received[0].headers['x-zill-signature']).toBe(
      `sha256=${createHmac('sha256', secret).update(received[0].body).digest('hex')}`,
    );
    expect((await list()).find((d) => d.id === id)).toMatchObject({
      lastSuccessAt: expect.any(String),
      lastFailureAt: null,
    });

    await request(ctx.http)
      .delete(path(`/${id}`))
      .set('Cookie', owner)
      .expect(204);
    expect((await list()).map((d) => d.id)).toEqual([slack.id]);
    await request(ctx.http)
      .delete(path(`/${id}`))
      .set('Cookie', owner)
      .expect(404);
    await clear();
  });

  it("keeps destinations within their team: other teams can't see or touch them", async () => {
    const mine = await create({ name: 'Mine', url: `${base}/mine` });
    const theirs = (
      await request(ctx.http)
        .post(path('', otherTeamId))
        .set('Cookie', outsider)
        .send({
          name: 'Theirs',
          type: 'slack',
          url: `${base}/theirs`,
          events: ['server_ready'],
        })
        .expect(201)
    ).body as { id: string };
    // Not a member: the team itself is 404.
    await request(ctx.http).get(path()).set('Cookie', outsider).expect(404);
    await request(ctx.http)
      .patch(path(`/${mine.id}`))
      .set('Cookie', outsider)
      .send({ name: 'Taken' })
      .expect(404);
    await request(ctx.http)
      .post(path(`/${mine.id}/test`))
      .set('Cookie', outsider)
      .expect(404);
    await request(ctx.http)
      .delete(path(`/${mine.id}`))
      .set('Cookie', outsider)
      .expect(404);
    // Another team's destination, through my team: 404 too.
    await request(ctx.http)
      .patch(path(`/${theirs.id}`))
      .set('Cookie', owner)
      .send({ name: 'Taken' })
      .expect(404);
    await request(ctx.http)
      .post(path(`/${theirs.id}/test`))
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http)
      .delete(path(`/${theirs.id}`))
      .set('Cookie', owner)
      .expect(404);
    expect((await list()).map((d) => d.name)).toEqual(['Mine']);
    expect(received).toEqual([]);
    // A notification of my team never queues a delivery to theirs.
    const n = await alerts.notify(
      teamId,
      'server_ready',
      'info',
      'Server Box is ready',
      null,
    );
    expect(await jobsOf(n.id)).toEqual([]);
    expect((await row(theirs.id)).name).toBe('Theirs');
    await clear();
  });

  it('refuses invalid destinations, a name taken, and an 11th', async () => {
    const valid = {
      name: 'Valid',
      type: 'webhook',
      url: `${base}/x`,
      events: ['update_failed'],
    };
    for (const body of [
      { ...valid, events: [] },
      { ...valid, events: ['run_failed'] },
      { ...valid, events: ['update_failed', 'update_failed'] },
      { ...valid, url: 'ftp://example.com/x' },
      { ...valid, url: `${base}/${'x'.repeat(500)}` },
      { ...valid, type: 'teams' },
      { ...valid, name: '' },
      { ...valid, name: '   ' },
      { ...valid, name: 'x'.repeat(61) },
      { ...valid, secret: 'mine' },
      { name: 'Valid', type: 'webhook', events: ['update_failed'] },
    ])
      await request(ctx.http)
        .post(path())
        .set('Cookie', owner)
        .send(body)
        .expect(400);
    const first = await create(valid);
    await request(ctx.http)
      .patch(path(`/${first.id}`))
      .set('Cookie', owner)
      .send({ type: 'slack' })
      .expect(400);
    await request(ctx.http)
      .patch(path(`/${first.id}`))
      .set('Cookie', owner)
      .send({ events: [] })
      .expect(400);
    await request(ctx.http)
      .post(path())
      .set('Cookie', owner)
      .send(valid)
      .expect(409);
    const second = await create({ ...valid, name: 'Second' });
    await request(ctx.http)
      .patch(path(`/${second.id}`))
      .set('Cookie', owner)
      .send({ name: 'Valid' })
      .expect(409);
    for (let i = 3; i <= 10; i++) await create({ ...valid, name: `D${i}` });
    const eleventh = await request(ctx.http)
      .post(path())
      .set('Cookie', owner)
      .send({ ...valid, name: 'Eleventh' })
      .expect(409);
    expect(eleventh.body.message).toBe('A team has at most 10 destinations');
    expect(await list()).toHaveLength(10);
    // Another team has its own ten.
    await request(ctx.http)
      .post(path('', otherTeamId))
      .set('Cookie', outsider)
      .send(valid)
      .expect(201);
    await clear();
  });

  it('stores no URL or secret in plain text: not in the database, not in a job', async () => {
    const url = `${base}/hook/PLAIN-URL-MARKER-5678?sig=QUERY-MARKER`;
    const { id, secret } = await create({
      name: 'Hidden',
      url,
      events: ['bootstrap_failed'],
    });
    const n = await alerts.notify(
      teamId,
      'bootstrap_failed',
      'warning',
      'Bootstrap of server Box failed',
      null,
    );
    const stored = await row(id);
    expect(stored.url).toMatch(/^v1\./);
    expect(stored.secret).toMatch(/^v1\./);
    expect(stored.url_hint).toBe(`${base}/…/RKER`);
    // Every table, every row.
    const tables = (await ctx.dataSource.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    )) as { table_name: string }[];
    expect(tables.map((t) => t.table_name)).toContain('destinations');
    for (const { table_name } of tables) {
      const [{ dump }] = await ctx.dataSource.query(
        `SELECT coalesce(string_agg(t::text, ' '), '') AS dump FROM "${table_name}" t`,
      );
      expect(dump, table_name).not.toMatch(/PLAIN-URL-MARKER|QUERY-MARKER/);
      expect(dump, table_name).not.toContain(secret as string);
    }
    const jobs = await jobsOf(n.id);
    expect(jobs.map((j) => j.data)).toEqual([
      { notificationId: n.id, destinationId: id },
    ]);
    expect(JSON.stringify(jobs.map((j) => [j.data, j.opts]))).not.toMatch(
      /PLAIN-URL-MARKER|QUERY-MARKER|127\.0\.0\.1/,
    );
    await clear();
  });

  it('queues one delivery per matching destination, and sends Slack and signed JSON to a local receiver', async () => {
    const webhook = await create({
      name: 'JSON',
      url: `${base}/json`,
      events: ['update_failed', 'server_problems'],
    });
    const slack = await create({
      name: 'Slack',
      type: 'slack',
      url: `${base}/slack`,
      events: ['server_problems'],
      productionOnly: true, // server events always pass
    });
    const other = await create({
      name: 'Backups',
      url: `${base}/backups`,
      events: ['backup_failed'],
    });
    await ctx.dataSource.query(`UPDATE servers SET name = 'R&D <eu>'`);
    await alerts.reachability(serverId, false);
    await ctx.dataSource.query(`UPDATE servers SET name = 'Box'`);
    const [n] = await ctx.dataSource.query(
      `SELECT id, kind, link FROM notifications`,
    );
    expect(n.kind).toBe('server_unreachable');
    const jobs = await jobsOf(n.id);
    expect(jobs.map((j) => j.data)).toEqual(
      [
        { notificationId: n.id, destinationId: webhook.id },
        { notificationId: n.id, destinationId: slack.id },
      ].sort((a, b) => a.destinationId.localeCompare(b.destinationId)),
    );
    expect(jobs.map((j) => j.data.destinationId)).not.toContain(other.id);
    for (const job of jobs)
      expect(job.opts).toMatchObject({
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      });
    for (const job of jobs)
      await delivery.deliver(job.data as NotificationDeliverJob);

    const open = `${loadConfig().publicUrl}${n.link}`;
    const json = received.find((r) => r.url === '/json');
    const slackSent = received.find((r) => r.url === '/slack');
    expect(JSON.parse(json?.body ?? '')).toEqual({
      text: 'Server R&D <eu> does not answer',
      kind: 'server_unreachable',
      severity: 'critical',
      link: n.link,
      createdAt: expect.any(String),
      url: open,
    });
    expect(json?.headers['content-type']).toBe('application/json');
    expect(json?.headers['user-agent']).toBe('Zillsh');
    expect(json?.headers['x-zill-signature']).toBe(
      `sha256=${createHmac('sha256', webhook.secret as string)
        .update(json?.body ?? '')
        .digest('hex')}`,
    );
    expect(JSON.parse(slackSent?.body ?? '')).toEqual({
      text: `*Critical*: Server R&amp;D &lt;eu&gt; does not answer <${open}|Open in Zillsh>`,
      blocks: [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Critical*: Server R&amp;D &lt;eu&gt; does not answer\n<${open}|Open in Zillsh>`,
          },
        },
      ],
    });
    expect(slackSent?.headers).not.toHaveProperty('x-zill-signature');
    for (const d of [webhook, slack])
      expect(await row(d.id)).toMatchObject({
        last_success_at: expect.any(Date),
        last_failure_at: null,
        last_error: null,
      });
    await clear();
  });

  it('with the Production switch, takes events about Production instances only, restores included', async () => {
    const all = await create({
      name: 'All',
      url: `${base}/all`,
      events: ['update_failed', 'restore_failed'],
    });
    const prod = await create({
      name: 'Prod',
      url: `${base}/prod`,
      events: ['update_failed', 'restore_failed'],
      productionOnly: true,
    });
    let port = 8100;
    const instance = async (id: string, name: string, production: boolean) => {
      port += 2;
      await ctx.dataSource.query(
        `INSERT INTO instances (id, team_id, name, server_id, odoo_version, hostname, production, status, http_port, gevent_port)
         VALUES ($1, $2, $3, $4, '17.0', $5, $6, 'running', $7, $7 + 1)`,
        [id, teamId, name, serverId, `${name}.zill.test`, production, port],
      );
      return { id, name };
    };
    const shop = await instance('shop0001', 'shop', true);
    const staging = await instance('stag0001', 'staging', false);
    // jobsOf sorts by destination.
    const destinationsOf = async (notificationId: string) =>
      (await jobsOf(notificationId)).map((j) => j.data.destinationId);
    const both = [all.id, prod.id].sort((a, b) => a.localeCompare(b));

    const onShop = await alerts.notify(
      teamId,
      'update_failed',
      'warning',
      'Update of shop failed',
      null,
      shop.id,
    );
    const onStaging = await alerts.notify(
      teamId,
      'update_failed',
      'warning',
      'Update of staging failed',
      null,
      staging.id,
    );
    expect(await destinationsOf(onShop.id)).toEqual(both);
    expect(await destinationsOf(onStaging.id)).toEqual([all.id]);

    // A restore names its instance itself: its run has no link to it.
    for (const target of [shop, staging]) {
      const [{ id: runId }] = await ctx.dataSource.query(
        `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'instance_restore', 'failed') RETURNING id`,
        [serverId],
      );
      await alerts.runFailed(runId, target);
    }
    const restores = (await ctx.dataSource.query(
      `SELECT id, instance_id, message, link FROM notifications WHERE kind = 'restore_failed' ORDER BY created_at`,
    )) as { id: string; instance_id: string; message: string; link: string }[];
    expect(restores).toEqual([
      {
        id: expect.any(String),
        instance_id: shop.id,
        message: 'Restore into shop failed',
        link: `/teams/${teamId}/instances/${shop.id}/backups`,
      },
      {
        id: expect.any(String),
        instance_id: staging.id,
        message: 'Restore into staging failed',
        link: `/teams/${teamId}/instances/${staging.id}/backups`,
      },
    ]);
    expect(await destinationsOf(restores[0].id)).toEqual(both);
    expect(await destinationsOf(restores[1].id)).toEqual([all.id]);
    await ctx.dataSource.query('DELETE FROM instances');
    await clear();
  });

  it('records the last failure after the last attempt only, in words that never hold the URL', async () => {
    const { id } = await create({
      name: 'Flaky',
      url: `${base}/flaky/URL-MARKER?key=QUERY-MARKER`,
      events: ['bootstrap_failed'],
    });
    const n = await alerts.notify(
      teamId,
      'bootstrap_failed',
      'warning',
      'Bootstrap of server Box failed',
      null,
    );
    const [job] = await jobsOf(n.id);
    status = 500;
    // Attempts 1 and 2 of 3: retried, nothing recorded yet.
    for (let attempt = 1; attempt <= 2; attempt++)
      await expect(
        delivery.deliver(job.data as NotificationDeliverJob, false),
      ).rejects.toThrow('Answered 500');
    expect(await row(id)).toMatchObject({
      last_failure_at: null,
      last_error: null,
    });
    await expect(
      delivery.deliver(job.data as NotificationDeliverJob, true),
    ).rejects.toThrow('Answered 500');
    expect(received).toHaveLength(3);
    const failed = await row(id);
    expect(failed).toMatchObject({
      last_failure_at: expect.any(Date),
      last_error: 'Answered 500',
      last_success_at: null,
    });

    // A success later doesn't clear the failure.
    status = 204;
    await delivery.deliver(job.data as NotificationDeliverJob);
    expect(await row(id)).toMatchObject({
      last_success_at: expect.any(Date),
      last_error: 'Answered 500',
    });

    // A test to an address that refuses: one attempt, its reason recorded.
    const closed = createServer();
    await new Promise<void>((resolve) =>
      closed.listen(0, '127.0.0.1', resolve),
    );
    const port = (closed.address() as AddressInfo).port;
    closed.close();
    await request(ctx.http)
      .patch(path(`/${id}`))
      .set('Cookie', owner)
      .send({ url: `http://127.0.0.1:${port}/gone/URL-MARKER` })
      .expect(200);
    const tested = await request(ctx.http)
      .post(path(`/${id}/test`))
      .set('Cookie', owner)
      .expect(200);
    expect(tested.body).toEqual({ ok: false, error: 'Could not connect' });
    const after = await row(id);
    expect(after.last_error).toBe('Could not connect');
    expect((after.last_failure_at as Date).getTime()).toBeGreaterThan(
      (failed.last_failure_at as Date).getTime(),
    );
    expect(JSON.stringify(await list())).not.toMatch(
      /URL-MARKER|QUERY-MARKER|RESPONSE-BODY/,
    );
    await clear();
  });

  it('sends a success to its destinations, never to the bell or its unread count', async () => {
    const { id } = await create({
      name: 'Deploys',
      url: `${base}/deploys`,
      events: ['server_ready', 'bootstrap_failed'],
    });
    const before = await bell();
    await alerts.succeeded({ kind: 'server_ready', serverId });
    const [n] = await ctx.dataSource.query(
      `SELECT id, kind, message, severity FROM notifications WHERE kind = 'server_ready'`,
    );
    expect(n).toMatchObject({
      message: 'Server Box is ready',
      severity: 'info',
    });
    const after = await bell();
    expect(after.items.map((i) => i.kind)).not.toContain('server_ready');
    expect(after.unread).toBe(before.unread);
    await request(ctx.http)
      .post(`/teams/${teamId}/notifications/read-all`)
      .set('Cookie', owner)
      .expect(204);
    expect(
      await ctx.dataSource.query(
        'SELECT 1 FROM notification_reads WHERE notification_id = $1',
        [n.id],
      ),
    ).toEqual([]);
    const [job] = await jobsOf(n.id);
    expect(job.data).toEqual({ notificationId: n.id, destinationId: id });
    await delivery.deliver(job.data as NotificationDeliverJob);
    expect(JSON.parse(received[0].body)).toMatchObject({
      text: 'Server Box is ready',
      kind: 'server_ready',
    });
    // A failure still reaches the bell.
    await alerts.runFailed(
      (
        await ctx.dataSource.query(
          `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'failed') RETURNING id`,
          [serverId],
        )
      )[0].id,
    );
    expect((await bell()).unread).toBe(1);
    // Raising a success never throws, even when what it names is gone.
    await expect(
      alerts.succeeded({
        kind: 'update_succeeded',
        instanceId: 'gone0001',
        updateId: 'not-a-uuid',
      }),
    ).resolves.toBeUndefined();
    await clear();
  });

  it("drops a deleted destination's queued deliveries", async () => {
    const { id } = await create({ name: 'Gone', url: `${base}/gone` });
    const n = await alerts.notify(
      teamId,
      'update_failed',
      'warning',
      'Update of shop failed',
      null,
    );
    const [job] = await jobsOf(n.id);
    await request(ctx.http)
      .delete(path(`/${id}`))
      .set('Cookie', owner)
      .expect(204);
    await delivery.deliver(job.data as NotificationDeliverJob);
    // A job queued before M14 has no destination: nothing is sent, to any.
    await create({ name: 'Kept', url: `${base}/kept` });
    await delivery.deliver({ notificationId: n.id } as NotificationDeliverJob);
    expect(received).toEqual([]);
    await clear();
  });
});
