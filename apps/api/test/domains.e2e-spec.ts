import { lookup } from 'node:dns/promises';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { INSTANCE_DOMAINS } from '../src/engine/jobs.js';
import { ActivityService } from '../src/modules/activity/activity.service.js';
import { CertificateProbe } from '../src/modules/instances/certificate-probe.js';
import { DnsResolver } from '../src/modules/instances/domain-check.js';
import { DomainsService } from '../src/modules/instances/domains.service.js';
import { AlertsService } from '../src/modules/monitoring/alerts.service.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests (test-env.ts): queued domains runs stay queued.
const password = 'a long enough password';
const DAY = 24 * 60 * 60_000;

interface Domain {
  id: string;
  name: string;
  main: boolean;
  redirect: boolean;
  certificate: string;
  check: { result: string; addresses: string[]; message: string | null };
  checkedAt: string | null;
}

describe('domains', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let outsider: string;
  let teamId: string;
  let otherTeamId: string;
  let serverId: string;
  let shop: string;
  let other: string;
  let www: Domain;

  const api = (path = '', instance = shop, team = teamId) =>
    `/teams/${team}/instances/${instance}/domains${path}`;
  const list = async (instance = shop, cookie = owner) =>
    (
      await request(ctx.http)
        .get(api('', instance))
        .set('Cookie', cookie)
        .expect(200)
    ).body as {
      domains: Domain[];
      run: { id: string; status: string; error: string | null } | null;
    };
  const add = (body: object, instance = shop, cookie = owner) =>
    request(ctx.http).post(api('', instance)).set('Cookie', cookie).send(body);
  const applyAgain = (instance = shop, cookie = owner) =>
    request(ctx.http).post(api('/apply', instance)).set('Cookie', cookie);
  const change = (id: string, body: object, cookie = owner) =>
    request(ctx.http)
      .patch(api(`/${id}`))
      .set('Cookie', cookie)
      .send(body);
  const instance = async (id = shop) =>
    (
      await request(ctx.http)
        .get(`/teams/${teamId}/instances/${id}`)
        .set('Cookie', owner)
        .expect(200)
    ).body as { hostname: string; domain: string | null; url: string };
  const domainsJobs = async () =>
    (await queue.getJobs(['waiting'])).filter(
      (j) => j.name === INSTANCE_DOMAINS,
    );
  /** The engine ends the instance's domains run. */
  const ran = (status = 'success') =>
    ctx.dataSource.query(
      `UPDATE runs SET status = $2, finished_at = now()
       WHERE id = (SELECT domains_run_id FROM instances WHERE id = $1)`,
      [shop, status],
    );
  const activities = async (kind: string) =>
    (
      await ctx.dataSource.query(
        'SELECT message FROM activities WHERE kind = $1 ORDER BY created_at',
        [kind],
      )
    ).map((r: { message: string }) => r.message) as string[];

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await queue.obliterate({ force: true });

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
    teamId = await newTeam('Acme');
    otherTeamId = await newTeam('Other');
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
    admin = await join(teamId, 'admin', 'admin@example.test');
    developer = await join(teamId, 'developer', 'dev@example.test');
    outsider = await join(otherTeamId, 'owner', 'outsider@example.test');
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
    serverId = (
      await request(ctx.http)
        .post(`/teams/${teamId}/servers`)
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'ready' WHERE id = $1`,
      [serverId],
    );
    const create = async (name: string) =>
      (
        await request(ctx.http)
          .post(`/teams/${teamId}/instances`)
          .set('Cookie', owner)
          .send({ name, serverId, odooVersion: '17.0' })
          .expect(201)
      ).body.instance.id as string;
    shop = await create('shop');
    other = await create('other');
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await ctx.app.close();
  });

  it('gives a new instance its host name as main domain', async () => {
    expect(await list()).toEqual({
      domains: [
        {
          id: expect.any(String),
          instanceId: shop,
          name: 'shop.zill.test',
          main: true,
          redirect: false,
          certificate: 'none',
          certificateExpiresAt: null,
          certificateError: null,
          certificateChallenge: null,
          check: null,
          checkedAt: null,
          createdAt: expect.any(String),
        },
      ],
      https: false,
      run: null,
    });
  });

  it('refuses changes while the creation runs, and stores them before a database', async () => {
    let res = await add({ name: 'www.acme.test' }).expect(409);
    expect(res.body.code).toBe('busy');
    res = await applyAgain().expect(409);
    expect(res.body.code).toBe('busy');
    // The creation failed: no database yet, so the change is only stored.
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'failed' WHERE id IN (SELECT run_id FROM updates WHERE instance_id = $1)`,
      [other],
    );
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'failed' WHERE id = $1`,
      [other],
    );
    res = await add({ name: 'shop.other.test' }, other).expect(201);
    expect(res.body.runId).toBeNull();
    expect(await domainsJobs()).toEqual([]);
    expect(await activities('domains.queued')).toEqual([
      'Domain shop.other.test added to other: the update that creates its database applies it',
    ]);
    // And renewing needs a database.
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ tls: 'letsencrypt', tlsEmail: 'ops@acme.test' })
      .expect(200);
    res = await request(ctx.http)
      .post(api(`/${res.body.domain.id}/renew`, other))
      .set('Cookie', owner)
      .expect(409);
    expect(res.body.code).toBe('no_database');
    // So does applying the domains again.
    res = await applyAgain(other).expect(409);
    expect(res.body.code).toBe('no_database');
    expect(await domainsJobs()).toEqual([]);
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ tls: 'none' })
      .expect(200);
  });

  it('adds a domain: a queued domains run, with ids only in its job, and Activity', async () => {
    // What the engine leaves after the creation.
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success' WHERE id IN (SELECT run_id FROM updates WHERE instance_id = $1)`,
      [shop],
    );
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'running', current_update_id =
         (SELECT id FROM updates WHERE instance_id = $1) WHERE id = $1`,
      [shop],
    );
    const res = await add({ name: 'WWW.Acme.test', redirect: true }).expect(
      201,
    );
    www = res.body.domain;
    expect(www).toMatchObject({
      name: 'www.acme.test',
      main: false,
      redirect: true,
      certificate: 'none',
    });
    const [job] = await domainsJobs();
    expect(job.id).toBe(res.body.runId);
    expect(job.data).toEqual({
      instanceId: shop,
      runId: res.body.runId,
      renew: [],
    });
    const [run] = await ctx.dataSource.query(
      'SELECT playbook, status, created_by FROM runs WHERE id = $1',
      [res.body.runId],
    );
    expect(run).toMatchObject({
      playbook: 'instance_domains',
      status: 'queued',
    });
    expect(run.created_by).toEqual(expect.any(String));
    expect((await list()).run).toMatchObject({
      id: res.body.runId,
      status: 'queued',
      error: null,
    });
    expect((await activities('domains.queued')).at(-1)).toBe(
      'Domain www.acme.test added to shop, redirecting',
    );

    // One run at a time.
    const busy = await add({ name: 'shop.acme.test' }).expect(409);
    expect(busy.body.code).toBe('busy');
    await ran('failed');
    await ctx.dataSource.query(
      `UPDATE runs SET log = 'TASK [x]\nfatal: [h]: FAILED! => {"msg": "Nginx refused the site"}\n'
       WHERE id = $1`,
      [res.body.runId],
    );
    expect((await list()).run).toMatchObject({
      status: 'failed',
      error: expect.any(String),
    });
  });

  it('keeps names unique across Zillsh, valid and lower-case', async () => {
    let res = await add({ name: 'www.acme.test' }, other).expect(409);
    expect(res.body.message).toBe(
      'www.acme.test is already a domain of another instance',
    );
    expect(res.body.code).toBeUndefined();
    res = await add({ name: 'WWW.ACME.TEST' }).expect(409);
    expect(res.body.message).toBe(
      'This instance already has the domain www.acme.test',
    );
    // Another instance's main domain is taken too.
    await add({ name: 'other.zill.test' }).expect(409);
    // And a new instance can't take a domain.
    res = await request(ctx.http)
      .post(`/teams/${teamId}/instances`)
      .set('Cookie', owner)
      .send({
        name: 'third',
        serverId,
        odooVersion: '17.0',
        domain: 'www.acme.test',
      })
      .expect(409);
    expect(res.body.message).toBe(
      'Another instance already answers at www.acme.test',
    );
    // Zillsh's own address is no instance's, as a domain or as a new instance's.
    const own =
      "zillsh.acme.test is Zillsh's own address: no instance can answer there";
    vi.stubEnv('ZILL_PUBLIC_URL', 'https://Zillsh.acme.test:8443');
    try {
      res = await add({ name: 'ZILLSH.acme.test' }).expect(409);
      expect(res.body.message).toBe(own);
      res = await request(ctx.http)
        .post(`/teams/${teamId}/instances`)
        .set('Cookie', owner)
        .send({
          name: 'third',
          serverId,
          odooVersion: '17.0',
          domain: 'zillsh.acme.test',
        })
        .expect(409);
      expect(res.body.message).toBe(own);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(
      await ctx.dataSource.query(
        `SELECT 1 FROM instance_domains WHERE name = 'zillsh.acme.test'`,
      ),
    ).toHaveLength(0);
    for (const name of ['*.acme.test', 'acme', 'a..b.test', '-a.test', ''])
      await add({ name }).expect(400);
    await add({ name: 'x.test', extra: 1 }).expect(400);
    await add({ name: 'x.test', redirect: 'yes' }).expect(400);
  });

  it('allows 20 domains per instance, the main one included', async () => {
    await ctx.dataSource.query(
      `INSERT INTO instance_domains (instance_id, name)
       SELECT $1, 'd' || n || '.acme.test' FROM generate_series(1, 18) n`,
      [shop],
    );
    const res = await add({ name: 'one-more.acme.test' }).expect(409);
    expect(res.body.message).toBe(
      'An instance has at most 20 domains: remove one first',
    );
    await ctx.dataSource.query(
      `DELETE FROM instance_domains WHERE name LIKE 'd%.acme.test'`,
    );
  });

  it('keeps one main domain that serves, and the host name follows it', async () => {
    const main = (await list()).domains[0];
    let res = await change(main.id, { redirect: true }).expect(400);
    expect(res.body.message).toBe(
      "The main domain can't redirect: the other domains redirect to it",
    );
    res = await change(main.id, { main: false }).expect(400);
    expect(res.body.message).toBe(
      'An instance always has a main domain: make another domain main instead',
    );
    res = await request(ctx.http)
      .delete(api(`/${main.id}`))
      .set('Cookie', owner)
      .expect(400);
    expect(res.body.message).toBe(
      "The main domain can't be removed: make another domain main first",
    );
    await change(main.id, { main: 'yes' }).expect(400);
    await change('not-a-uuid', { main: true }).expect(400);
    await change('00000000-0000-4000-8000-000000000000', {
      main: true,
    }).expect(404);

    // Nothing to change: nothing queued.
    res = await change(main.id, { main: true, redirect: false }).expect(200);
    expect(res.body.runId).toBeNull();

    // www redirects: making it main makes it serve, and the host name follows.
    res = await change(www.id, { main: true }).expect(200);
    expect(res.body.domain).toMatchObject({ main: true, redirect: false });
    expect(res.body.runId).toEqual(expect.any(String));
    expect(await instance()).toMatchObject({
      hostname: 'www.acme.test',
      domain: 'www.acme.test',
      url: 'http://www.acme.test',
    });
    expect((await list()).domains.map((d) => [d.name, d.main])).toEqual([
      ['www.acme.test', true],
      ['shop.zill.test', false],
    ]);
    expect((await activities('domains.queued')).at(-1)).toBe(
      'Main domain of shop now www.acme.test',
    );
    await ran();

    // The default host name back as main: domain is null again.
    await change(main.id, { main: true }).expect(200);
    expect(await instance()).toMatchObject({
      hostname: 'shop.zill.test',
      domain: null,
    });
    await ran();
    res = await change(www.id, { redirect: true }).expect(200);
    expect(res.body.domain.redirect).toBe(true);
    expect((await activities('domains.queued')).at(-1)).toBe(
      'Domain www.acme.test of shop now redirects to the main domain',
    );
    await ran();
  });

  it('lets owners and admins change, and every member see and check', async () => {
    vi.spyOn(ctx.app.get(DnsResolver), 'resolve').mockRejectedValue(
      Object.assign(new Error('queryA ENOTFOUND'), { code: 'ENOTFOUND' }),
    );
    await ctx.dataSource.query(
      'UPDATE instances SET production = true WHERE id = $1',
      [shop],
    );
    for (const req of [
      request(ctx.http).post(api()).send({ name: 'dev.acme.test' }),
      request(ctx.http)
        .patch(api(`/${www.id}`))
        .send({ redirect: false }),
      request(ctx.http).delete(api(`/${www.id}`)),
      request(ctx.http).post(api(`/${www.id}/renew`)),
      request(ctx.http).post(api('/apply')),
    ])
      await req.set('Cookie', developer).expect(403);
    expect((await list(shop, developer)).domains).toHaveLength(2);
    const checked = await request(ctx.http)
      .post(api(`/${www.id}/check`))
      .set('Cookie', developer)
      .expect(200);
    expect(checked.body).toMatchObject({
      name: 'www.acme.test',
      check: { result: 'not_found', addresses: [], message: null },
      checkedAt: expect.any(String),
    });
    expect(await domainsJobs()).toHaveLength(4); // checking queues nothing

    // Admins change a production instance's domains.
    const res = await add({ name: 'shop.acme.test' }, shop, admin).expect(201);
    await ran();

    // Another team sees nothing.
    await request(ctx.http).get(api()).set('Cookie', outsider).expect(404);
    await request(ctx.http)
      .get(api('', shop, otherTeamId))
      .set('Cookie', outsider)
      .expect(404);
    await request(ctx.http)
      .post(api(`/${res.body.domain.id}/check`, shop, otherTeamId))
      .set('Cookie', outsider)
      .expect(404);
    // A domain of another instance is not found through this one.
    const [foreign] = (await list(other)).domains;
    await change(foreign.id, { redirect: true }).expect(404);
  });

  it('stores Check DNS: an address that answers nothing is an error', async () => {
    vi.spyOn(ctx.app.get(DnsResolver), 'resolve').mockResolvedValue([
      '127.0.0.1',
    ]);
    const res = await request(ctx.http)
      .post(api(`/${www.id}/check`))
      .set('Cookie', owner)
      .expect(200);
    expect(res.body.check).toEqual({
      result: 'error',
      addresses: ['127.0.0.1'],
      message: expect.stringMatching(/port 80/),
      proxied: false,
      hint: null,
    });
    expect(
      (await list()).domains.find((d) => d.id === www.id)?.check.result,
    ).toBe('error');
  });

  it("renews with Let's Encrypt only, naming the domain in the job", async () => {
    let res = await request(ctx.http)
      .post(api(`/${www.id}/renew`))
      .set('Cookie', owner)
      .expect(400);
    expect(res.body.message).toMatch(/Let's Encrypt/);
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ tls: 'letsencrypt', tlsEmail: 'ops@acme.test' })
      .expect(200);
    res = await request(ctx.http)
      .post(api(`/${www.id}/renew`))
      .set('Cookie', admin)
      .expect(202);
    const job = (await domainsJobs()).find((j) => j.id === res.body.runId);
    expect(job?.data).toEqual({
      instanceId: shop,
      runId: res.body.runId,
      renew: [www.id],
    });
    expect((await activities('domains.queued')).at(-1)).toBe(
      'Certificate renewal of www.acme.test queued for shop',
    );
    await ran();
  });

  it('applies the domains again, renewing nothing, and refuses while a run is going', async () => {
    const res = await applyAgain(shop, admin).expect(202);
    const job = (await domainsJobs()).find((j) => j.id === res.body.runId);
    expect(job?.data).toEqual({
      instanceId: shop,
      runId: res.body.runId,
      renew: [],
    });
    const [run] = await ctx.dataSource.query(
      'SELECT playbook, status FROM runs WHERE id = $1',
      [res.body.runId],
    );
    expect(run).toEqual({ playbook: 'instance_domains', status: 'queued' });
    expect((await list()).run).toMatchObject({
      id: res.body.runId,
      status: 'queued',
    });
    expect((await activities('domains.queued')).at(-1)).toBe(
      'Domains run of shop queued',
    );

    const busy = await applyAgain().expect(409);
    expect(busy.body.code).toBe('busy');
    await ran();
  });

  it('refuses changes on a server that is not ready, and on an instance being removed', async () => {
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'new' WHERE id = $1`,
      [serverId],
    );
    let res = await change(www.id, { redirect: false }).expect(409);
    expect(res.body.code).toBe('server_not_ready');
    res = await applyAgain().expect(409);
    expect(res.body.code).toBe('server_not_ready');
    // Nothing was stored.
    expect((await list()).domains.find((d) => d.id === www.id)?.redirect).toBe(
      true,
    );
    await ctx.dataSource.query(
      `UPDATE servers SET status = 'ready' WHERE id = $1`,
      [serverId],
    );

    await ctx.dataSource.query(
      `UPDATE instances SET status = 'removing' WHERE id = $1`,
      [shop],
    );
    res = await change(www.id, { redirect: false }).expect(409);
    expect(res.body.code).toBe('removing');
    res = await applyAgain().expect(409);
    expect(res.body.code).toBe('removing');
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'running' WHERE id = $1`,
      [shop],
    );
  });

  it('removes a domain with a domains run', async () => {
    const res = await request(ctx.http)
      .delete(api(`/${www.id}`))
      .set('Cookie', owner)
      .expect(200);
    expect(res.body.runId).toEqual(expect.any(String));
    expect((await list()).domains.map((d) => d.name)).toEqual([
      'shop.zill.test',
      'shop.acme.test',
    ]);
    expect((await activities('domains.queued')).at(-1)).toBe(
      'Domain www.acme.test removed from shop',
    );
    await ran();
    // Free again for any instance.
    await add({ name: 'www.acme.test' }, other).expect(201);
  });

  it('warns once per domain when a certificate expires within 14 days', async () => {
    // The engine's (workers are off here), from the api's services.
    const probe = new CertificateProbe(
      ctx.dataSource,
      ctx.app.get(AlertsService),
      ctx.app.get(ActivityService),
      ctx.app.get(DnsResolver),
      queue,
    );
    const now = new Date();
    let expiry = new Date(now.getTime() + 10 * DAY);
    const read = vi.spyOn(probe, 'read').mockImplementation(async () => expiry);
    await ctx.dataSource.query(
      `UPDATE instance_domains SET certificate = 'issued' WHERE instance_id = $1`,
      [shop],
    );
    const warnings = async () =>
      (
        await ctx.dataSource.query(
          `SELECT message, severity, link, instance_id FROM notifications
           WHERE kind = 'certificate_expiring' ORDER BY created_at`,
        )
      ).map((r: { message: string }) => r.message) as string[];

    expect(await probe.probeAll(now)).toBe(2);
    expect(read).toHaveBeenCalledTimes(2);
    const day = expiry.toISOString().slice(0, 10);
    expect((await warnings()).sort()).toEqual([
      `Certificate of shop.acme.test (shop) expires on ${day}: automatic renewal is failing`,
      `Certificate of shop.zill.test (shop) expires on ${day}: automatic renewal is failing`,
    ]);
    const [row] = await ctx.dataSource.query(
      `SELECT severity, link, instance_id FROM notifications WHERE kind = 'certificate_expiring' LIMIT 1`,
    );
    expect(row).toEqual({
      severity: 'warning',
      link: `/teams/${teamId}/instances/${shop}/domains`,
      instance_id: shop,
    });
    const [stored] = await ctx.dataSource.query(
      `SELECT certificate_expires_at FROM instance_domains WHERE name = 'shop.zill.test'`,
    );
    expect(stored.certificate_expires_at).toEqual(expiry);

    // The next day, the same certificate: no second warning.
    await probe.probeAll(new Date(now.getTime() + DAY));
    expect(await warnings()).toHaveLength(2);
    // Renewed fine: none either.
    expiry = new Date(now.getTime() + 89 * DAY);
    await probe.probeAll(now);
    expect(await warnings()).toHaveLength(2);
    // Renewed, then failing again: a later expiry warns again.
    expiry = new Date(now.getTime() + 12 * DAY);
    await probe.probeAll(now);
    expect(await warnings()).toHaveLength(4);

    // Only teams on Let's Encrypt, and only issued certificates.
    read.mockClear();
    await ctx.dataSource.query(
      `UPDATE instance_domains SET certificate = 'failed' WHERE name = 'shop.acme.test'`,
    );
    expect(await probe.probeAll(now)).toBe(1);
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ tls: 'none' })
      .expect(200);
    expect(await probe.probeAll(now)).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('in the cluster: cert-manager decides about certificates, not the team', async () => {
    const id = 'c1u5t3r8';
    const [{ id: clusterId }] = await ctx.dataSource.query(
      `INSERT INTO servers (team_id, name, kind, status) VALUES ($1, 'K8s', 'cluster', 'ready') RETURNING id`,
      [teamId],
    );
    await ctx.dataSource.query(
      `INSERT INTO instances (id, team_id, server_id, name, odoo_version, hostname, volume_gb, status, production, current_update_id)
       VALUES ($1, $2, $3, 'inside', '17.0', 'inside.zill.test', 10, 'running', false, gen_random_uuid())`,
      [id, teamId, clusterId],
    );
    const domain = async (name: string, main: boolean, certificate: string) =>
      (
        await ctx.dataSource.query(
          `INSERT INTO instance_domains (instance_id, name, main, certificate) VALUES ($1, $2, $3, $4) RETURNING id`,
          [id, name, main, certificate],
        )
      )[0].id as string;
    const main = await domain('inside.zill.test', true, 'issued');
    const bad = await domain('bad.inside.test', false, 'failed');
    const done = () =>
      ctx.dataSource.query(
        `UPDATE runs SET status = $2, finished_at = now()
         WHERE id = (SELECT domains_run_id FROM instances WHERE id = $1)`,
        [id, 'success'],
      );
    // The team has no Let's Encrypt here.
    const [{ tls }] = await ctx.dataSource.query(
      'SELECT tls FROM teams WHERE id = $1',
      [teamId],
    );
    expect(tls).toBe('none');
    expect(await list(id)).toMatchObject({ https: true });
    expect((await instance(id)).url).toBe('https://inside.zill.test');

    // Renew: refused for a certificate that is there, a new try without one.
    const renew = (domainId: string) =>
      request(ctx.http)
        .post(api(`/${domainId}/renew`, id))
        .set('Cookie', owner);
    const refused = await renew(main).expect(409);
    expect(refused.body.message).toBe(
      'cert-manager renews the certificates of K8s by itself: there is nothing to ask for',
    );
    expect(refused.body.code).toBeUndefined();
    await renew(bad).expect(202);
    await done();
    await add({ name: 'www.inside.test', redirect: true }, id).expect(201);
    await done();

    // Check DNS in production: an internal address is tried here, not on a server.
    const service = ctx.app.get(DomainsService);
    const database = new URL(process.env.DATABASE_URL!).hostname; // has no port 80
    const { address } = await lookup(database);
    vi.spyOn(ctx.app.get(DnsResolver), 'resolve').mockResolvedValue([address]);
    Object.assign(service, { production: true });
    try {
      const inside = await service.check(teamId, id, main);
      expect(inside.check?.result).toBe('error');
      const server = await service.check(
        teamId,
        shop,
        (await list()).domains[0].id,
      );
      expect(server.check?.result).toBe('private');
    } finally {
      Object.assign(service, { production: false });
    }

    // The daily expiry, as cert-manager says it.
    const probe = new CertificateProbe(
      ctx.dataSource,
      ctx.app.get(AlertsService),
      ctx.app.get(ActivityService),
      ctx.app.get(DnsResolver),
      queue,
    );
    const now = new Date();
    const expiry = new Date(now.getTime() + 5 * DAY);
    const read = vi.spyOn(probe, 'read');
    expect(await probe.probeAll(now, () => null)).toBe(0);
    expect(
      await probe.probeAll(now, (of, name) =>
        of === id && name === 'inside.zill.test' ? expiry : undefined,
      ),
    ).toBe(1);
    expect(read).not.toHaveBeenCalled();
    const [warning] = await ctx.dataSource.query(
      `SELECT message FROM notifications WHERE kind = 'certificate_expiring' AND instance_id = $1`,
      [id],
    );
    expect(warning.message).toContain('Certificate of inside.zill.test');

    // One that came late gets a run, unless something runs.
    expect(await probe.applyIssued(id, ['bad.inside.test'])).toBe(true);
    expect(await probe.applyIssued(id, ['bad.inside.test'])).toBe(false);
    expect((await activities('domains.queued')).at(-1)).toBe(
      'HTTPS for bad.inside.test queued for inside',
    );
    await done();
    await ctx.dataSource.query('DELETE FROM instances WHERE id = $1', [id]);
    await ctx.dataSource.query('DELETE FROM servers WHERE id = $1', [
      clusterId,
    ]);
  });

  it('migrates every instance: its host name becomes its main domain', async () => {
    expect(ctx.dataSource.migrations.slice(-13).map((m) => m.name)).toEqual([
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
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ tls: 'letsencrypt' })
      .expect(200);
    for (let i = 0; i < 13; i++) await ctx.dataSource.undoLastMigration();
    await ctx.dataSource.runMigrations();
    const rows = await ctx.dataSource.query(
      `SELECT i.name AS instance, d.name, d.main, d.redirect, d.certificate, d.certificate_challenge
       FROM instance_domains d JOIN instances i ON i.id = d.instance_id ORDER BY i.name`,
    );
    // shop has a database on Let's Encrypt, so a certificate; other has none.
    // T-104: every certificate before it was proven over HTTP.
    expect(rows).toEqual([
      {
        instance: 'other',
        name: 'other.zill.test',
        main: true,
        redirect: false,
        certificate: 'none',
        certificate_challenge: null,
      },
      {
        instance: 'shop',
        name: 'shop.zill.test',
        main: true,
        redirect: false,
        certificate: 'issued',
        certificate_challenge: 'http',
      },
    ]);
    const [{ domains_run_id }] = await ctx.dataSource.query(
      'SELECT domains_run_id FROM instances WHERE id = $1',
      [shop],
    );
    expect(domains_run_id).toBeNull();
    expect((await instance()).url).toBe('https://shop.zill.test');
  });
});
