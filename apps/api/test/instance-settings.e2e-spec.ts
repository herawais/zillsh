import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { INSTANCE_CONFIGURE } from '../src/engine/jobs.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests (test-env.ts), so queued settings runs stay queued.
const password = 'a long enough password';

describe('instance settings', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let teamId: string;
  let otherTeamId: string;
  /** Instances by branch: main is staging, live is production, fresh never deployed. */
  const ids: Record<string, string> = {};
  let otherInstance: string;

  const settings = (id: string, team = teamId) =>
    `/teams/${team}/instances/${id}/settings`;
  const put = (who: string, id: string, body: object) =>
    request(ctx.http).put(settings(id)).set('Cookie', who).send(body);
  const runCount = async () =>
    (
      await ctx.dataSource.query(
        `SELECT count(*)::int AS n FROM runs WHERE playbook = 'instance_configure'`,
      )
    )[0].n as number;
  /** What the engine does when a settings run succeeds. */
  const applied = (id: string) =>
    ctx.dataSource.query(
      `UPDATE instances SET odoo_options = pending_settings->'odooOptions',
         python_packages = pending_settings->'pythonPackages', pending_settings = NULL
       WHERE id = $1`,
      [id],
    );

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
    const newTeam = async (name: string) => {
      const id = (
        await request(ctx.http)
          .post('/teams')
          .set('Cookie', owner)
          .send({ name })
      ).body.id as string;
      await request(ctx.http)
        .patch(`/teams/${id}`)
        .set('Cookie', owner)
        .send({ baseDomain: 'zill.test' })
        .expect(200);
      const serverId = (
        await request(ctx.http)
          .post(`/teams/${id}/servers`)
          .set('Cookie', owner)
          .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
      ).body.id as string;
      const projectId = (
        await request(ctx.http)
          .post(`/teams/${id}/projects`)
          .set('Cookie', owner)
          .send({
            name: 'Addons',
            gitUrl: 'git@testserver:/srv/git/sample_addons.git',
            odooVersion: '17.0',
            serverId,
          })
      ).body.id as string;
      return { id, projectId };
    };
    const team = await newTeam('Acme');
    teamId = team.id;
    const other = await newTeam('Other');
    otherTeamId = other.id;
    const join = async (role: string, email: string) => {
      const { token } = (
        await request(ctx.http)
          .post(`/teams/${teamId}/invites`)
          .set('Cookie', owner)
          .send({ role })
      ).body;
      return sessionCookie(
        await request(ctx.http)
          .post(`/invites/${token}/accept`)
          .send({ name: email, email, password }),
      );
    };
    admin = await join('admin', 'admin@example.test');
    developer = await join('developer', 'dev@example.test');

    const build = async (t: string, projectId: string, branch: string) => {
      await request(ctx.http)
        .post(`/teams/${t}/projects/${projectId}/branches/${branch}/builds`)
        .set('Cookie', owner)
        .expect(202);
      const [row] = await ctx.dataSource.query(
        `SELECT i.id FROM instances i JOIN branches b ON b.id = i.branch_id
         WHERE b.project_id = $1 AND b.name = $2`,
        [projectId, branch],
      );
      return row.id as string;
    };
    for (const branch of ['main', 'live', 'fresh'])
      ids[branch] = await build(teamId, team.projectId, branch);
    otherInstance = await build(otherTeamId, other.projectId, 'main');
    // As if deployed: the latest build is current. `fresh` never was.
    await ctx.dataSource.query(
      `UPDATE instances i SET status = 'running', current_build_id = b.id
       FROM builds b WHERE b.branch_id = i.branch_id AND i.id <> $1`,
      [ids.fresh],
    );
    for (const [branch, stage] of [
      ['main', 'staging'],
      ['live', 'production'],
    ])
      await request(ctx.http)
        .patch(`/teams/${teamId}/projects/${team.projectId}/branches/${branch}`)
        .set('Cookie', owner)
        .send({ stage })
        .expect(200);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('lets every member read them, empty for a new instance', async () => {
    for (const who of [owner, admin, developer]) {
      const res = await request(ctx.http)
        .get(settings(ids.main))
        .set('Cookie', who)
        .expect(200);
      expect(res.body).toEqual({
        odooOptions: {},
        pythonPackages: [],
        requirements: null,
        pending: null,
        lastRun: null,
      });
    }
  });

  it('lets owners and admins change them, and production only owners', async () => {
    const body = { odooOptions: { workers: '2' }, pythonPackages: [] };
    await put(developer, ids.main, body).expect(403);
    await put(developer, ids.live, body).expect(403);
    const refused = await put(admin, ids.live, body).expect(403);
    expect(refused.body.message).toBe(
      'Only owners change the settings of a production instance',
    );
    expect(await runCount()).toBe(0);

    // An admin on staging: stored as pending, with a queued run and its job.
    const res = await put(admin, ids.main, {
      odooOptions: { workers: '2', limit_time_real: '240' },
      pythonPackages: ['tabulate==0.9.0'],
    }).expect(202);
    expect(res.body).toMatchObject({
      odooOptions: {},
      pythonPackages: [],
      pending: {
        odooOptions: { workers: '2', limit_time_real: '240' },
        pythonPackages: ['tabulate==0.9.0'],
        runId: expect.any(String),
      },
      lastRun: { id: res.body.pending.runId, status: 'queued' },
    });
    const { runId } = res.body.pending;
    const [run] = await ctx.dataSource.query(
      `SELECT playbook, status, created_by FROM runs WHERE id = $1`,
      [runId],
    );
    expect(run).toMatchObject({
      playbook: 'instance_configure',
      status: 'queued',
    });
    const job = await queue.getJob(runId);
    expect(job?.name).toBe(INSTANCE_CONFIGURE);
    expect(job?.data).toEqual({ instanceId: ids.main, runId });
    const [activity] = await ctx.dataSource.query(
      `SELECT kind, message, link, instance_id FROM activities WHERE kind LIKE 'settings.%'`,
    );
    expect(activity).toEqual({
      kind: 'settings.queued',
      message: 'Settings change for main on Addons queued',
      link: expect.stringMatching(
        new RegExp(
          `^/teams/${teamId}/projects/.+/instances/${ids.main}/settings$`,
        ),
      ),
      instance_id: ids.main,
    });
    // Developers see the pending change too.
    const seen = await request(ctx.http)
      .get(settings(ids.main))
      .set('Cookie', developer)
      .expect(200);
    expect(seen.body.pending.runId).toBe(runId);

    // While it is pending, nothing else is accepted.
    const busy = await put(owner, ids.main, body).expect(409);
    expect(busy.body.message).toMatch(/being applied/);
    expect(await runCount()).toBe(1);

    // The owner on production.
    await put(owner, ids.live, body).expect(202);
    expect(await runCount()).toBe(2);
  });

  it('answers without a run when nothing changed', async () => {
    await applied(ids.main);
    const before = await runCount();
    const res = await put(admin, ids.main, {
      // Options in another order are the same options.
      odooOptions: { limit_time_real: '240', workers: '2' },
      pythonPackages: ['tabulate==0.9.0'],
    }).expect(200);
    expect(res.body).toMatchObject({
      odooOptions: { workers: '2', limit_time_real: '240' },
      pythonPackages: ['tabulate==0.9.0'],
      pending: null,
    });
    expect(await runCount()).toBe(before);
  });

  it('refuses invalid settings with 400, naming each field and line', async () => {
    const before = await runCount();
    const res = await put(owner, ids.main, {
      odooOptions: {
        workers: 'abc',
        db_name: 'x',
        smtp_server: 'smtp.example.test',
      },
      pythonPackages: [
        'tabulate==0.9.0',
        '-e .',
        'x @ https://example.com/x.tar.gz',
      ],
    }).expect(400);
    expect(res.body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: [
        'odooOptions.workers must be a whole number of 0 or more',
        'odooOptions.db_name is set by Zillsh',
        'odooOptions.smtp_server can only be set in production: this stage catches mail',
        expect.stringMatching(/^pythonPackages\[1\] must be a package name/),
        expect.stringMatching(/^pythonPackages\[2\] must be a package name/),
      ],
      errors: [
        {
          field: 'odooOptions',
          option: 'workers',
          message: 'must be a whole number of 0 or more',
        },
        {
          field: 'odooOptions',
          option: 'db_name',
          message: 'is set by Zillsh',
        },
        {
          field: 'odooOptions',
          option: 'smtp_server',
          message: 'can only be set in production: this stage catches mail',
        },
        { field: 'pythonPackages', index: 1, message: expect.any(String) },
        { field: 'pythonPackages', index: 2, message: expect.any(String) },
      ],
    });
    // The body's shape, before any rule.
    for (const body of [
      { odooOptions: { workers: '2' } },
      { odooOptions: ['workers'], pythonPackages: [] },
      { odooOptions: {}, pythonPackages: 'tabulate' },
      { odooOptions: {}, pythonPackages: [], extra: true },
    ])
      await put(owner, ids.main, body).expect(400);
    await put(owner, ids.main, {
      odooOptions: { x: "{{ lookup('pipe','id') }}" },
      pythonPackages: [],
    }).expect(400);
    expect(await runCount()).toBe(before);
    const kept = await request(ctx.http)
      .get(settings(ids.main))
      .set('Cookie', owner);
    expect(kept.body).toMatchObject({
      odooOptions: { workers: '2', limit_time_real: '240' },
      pending: null,
    });
  });

  it('keeps smtp_* options applied in production through a move to staging', async () => {
    // Production stores an SMTP server.
    await applied(ids.live);
    await put(owner, ids.live, {
      odooOptions: { smtp_server: 'smtp.example.test' },
      pythonPackages: [],
    }).expect(202);
    await applied(ids.live);
    await ctx.dataSource.query(
      `UPDATE branches SET stage = 'staging' WHERE id = (SELECT branch_id FROM instances WHERE id = $1)`,
      [ids.live],
    );
    // Unchanged, it may stay; a new value may not.
    await put(admin, ids.live, {
      odooOptions: { smtp_server: 'smtp.example.test', workers: '3' },
      pythonPackages: [],
    }).expect(202);
    await applied(ids.live);
    await put(admin, ids.live, {
      odooOptions: { smtp_server: 'other.example.test', workers: '3' },
      pythonPackages: [],
    }).expect(400);
  });

  it('refuses an instance that was never deployed, or is being removed', async () => {
    const body = { odooOptions: { workers: '2' }, pythonPackages: [] };
    const fresh = await put(owner, ids.fresh, body).expect(409);
    expect(fresh.body.message).toBe(
      'Deploy this instance before changing its settings',
    );
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'removing' WHERE id = $1`,
      [ids.main],
    );
    await put(owner, ids.main, body).expect(409);
    await ctx.dataSource.query(
      `UPDATE instances SET status = 'running' WHERE id = $1`,
      [ids.main],
    );
  });

  it("answers 404 for another team's instance", async () => {
    const body = { odooOptions: {}, pythonPackages: [] };
    // Through this team's path: not in the team.
    await request(ctx.http)
      .get(settings(otherInstance))
      .set('Cookie', admin)
      .expect(404);
    await put(owner, otherInstance, body).expect(404);
    // Through the other team's path: not a member.
    await request(ctx.http)
      .get(settings(otherInstance, otherTeamId))
      .set('Cookie', admin)
      .expect(404);
    await request(ctx.http)
      .put(settings(otherInstance, otherTeamId))
      .set('Cookie', admin)
      .send(body)
      .expect(404);
    for (const id of ['nonexist', 'NOT-AN-ID'])
      await request(ctx.http)
        .get(settings(id))
        .set('Cookie', owner)
        .expect(404);
  });
});
