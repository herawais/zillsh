import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests (test-env.ts), so queued jobs stay queued.
const password = 'a long enough password';
const sha = (c: string) => c.repeat(40);

describe('projects, branches, builds and webhooks', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let outsider: string;
  let teamId: string;
  let serverId: string;
  let project: {
    id: string;
    webhookUrl: string;
    webhookSecret: string;
    deployKey: string;
  };

  const projects = (path = '') => `/teams/${teamId}/projects${path}`;
  const webhook = (
    body: object,
    headers: (raw: string) => Record<string, string>,
  ) => {
    const raw = JSON.stringify(body);
    return request(ctx.http)
      .post(`/webhooks/git/${project.id}`)
      .set('Content-Type', 'application/json')
      .set(headers(raw))
      .send(raw);
  };
  const github =
    (event = 'push') =>
    (raw: string) => ({
      'X-GitHub-Event': event,
      'X-Hub-Signature-256': `sha256=${createHmac('sha256', project.webhookSecret).update(raw).digest('hex')}`,
    });
  const latestBuild = async (branch: string) =>
    (
      await request(ctx.http)
        .get(projects(`/${project.id}/builds?branch=${branch}`))
        .set('Cookie', owner)
    ).body[0];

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
    teamId = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Acme' })
    ).body.id;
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
    const other = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Other' })
    ).body.id;
    outsider = await join(other, 'developer', 'outsider@example.test');
    serverId = (
      await request(ctx.http)
        .post(`/teams/${teamId}/servers`)
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('refuses to build before the team has a base domain', async () => {
    project = (
      await request(ctx.http)
        .post(projects())
        .set('Cookie', owner)
        .send({
          name: 'Acme Addons',
          gitUrl: 'git@testserver:/srv/git/sample_addons.git',
          odooVersion: '17.0',
          serverId,
        })
        .expect(201)
    ).body;
    const res = await request(ctx.http)
      .post(projects(`/${project.id}/branches/main/builds`))
      .set('Cookie', owner)
      .expect(409);
    expect(res.body.message).toMatch(/base domain/);
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
  });

  it('returns the deploy key, webhook URL and secret once, and stores secrets encrypted', async () => {
    expect(project.deployKey).toMatch(/^ssh-ed25519 \S+ zill$/);
    expect(project.webhookUrl).toBe(
      `${process.env.ZILL_PUBLIC_URL}/api/webhooks/git/${project.id}`,
    );
    expect(project.webhookSecret).toMatch(/^[0-9a-f]{64}$/);

    const shown = await request(ctx.http)
      .get(projects(`/${project.id}`))
      .set('Cookie', owner)
      .expect(200);
    expect(shown.text).not.toContain(project.webhookSecret);
    expect(shown.text).not.toMatch(
      /PRIVATE KEY|deployPrivateKey|webhookSecret/,
    );
    const [row] = await ctx.dataSource.query(
      'SELECT deploy_private_key, webhook_secret FROM projects WHERE id = $1',
      [project.id],
    );
    expect(row.deploy_private_key).toMatch(/^v1\./);
    expect(row.webhook_secret).toMatch(/^v1\./);
    expect(row.webhook_secret).not.toContain(project.webhookSecret);
  });

  it('queues a build from a verified GitHub, Gitea or GitLab push, with ids only in the job', async () => {
    await webhook(
      {
        ref: 'refs/heads/main',
        after: sha('a'),
        head_commit: { message: 'Add the sample module\n\nDetails' },
      },
      github(),
    ).expect(204);
    const build = await latestBuild('main');
    expect(build).toMatchObject({
      branch: 'main',
      commit: sha('a'),
      commitMessage: 'Add the sample module',
      trigger: 'push',
      status: 'queued',
    });
    const job = await queue.getJob(build.runId);
    expect(job?.name).toBe('instance.deploy');
    expect(job?.data).toEqual({ buildId: build.id, runId: build.runId });

    await webhook({ ref: 'refs/heads/gitea', after: sha('b') }, (raw) => ({
      'X-Gitea-Event': 'push',
      'X-Gitea-Signature': createHmac('sha256', project.webhookSecret)
        .update(raw)
        .digest('hex'),
    })).expect(204);
    expect((await latestBuild('gitea')).commit).toBe(sha('b'));

    await webhook(
      {
        ref: 'refs/heads/gitlab',
        after: sha('c'),
        commits: [{ id: sha('c'), message: 'From GitLab' }],
      },
      () => ({
        'X-Gitlab-Event': 'Push Hook',
        'X-Gitlab-Token': project.webhookSecret,
      }),
    ).expect(204);
    expect(await latestBuild('gitlab')).toMatchObject({
      commit: sha('c'),
      commitMessage: 'From GitLab',
    });

    const shown = await request(ctx.http)
      .get(projects(`/${project.id}`))
      .set('Cookie', owner);
    const main = shown.body.branches.find(
      (b: { name: string }) => b.name === 'main',
    );
    expect(main.instance).toMatchObject({
      hostname: 'main-acme-addons.zill.test',
      url: 'http://main-acme-addons.zill.test',
      status: 'deploying',
    });
  });

  it('refuses unverified webhooks and creates nothing', async () => {
    const before = await ctx.dataSource.query(
      'SELECT count(*)::int AS n FROM builds',
    );
    const body = { ref: 'refs/heads/evil', after: sha('d') };
    await webhook(body, () => ({ 'X-GitHub-Event': 'push' })).expect(401);
    await webhook(body, () => ({
      'X-GitHub-Event': 'push',
      'X-Hub-Signature-256': `sha256=${'0'.repeat(64)}`,
    })).expect(401);
    const signedOther = `sha256=${createHmac('sha256', project.webhookSecret).update('{"other":1}').digest('hex')}`;
    await webhook(body, () => ({
      'X-GitHub-Event': 'push',
      'X-Hub-Signature-256': signedOther,
    })).expect(401);
    await webhook(body, () => ({
      'X-Gitlab-Event': 'Push Hook',
      'X-Gitlab-Token': 'guess',
    })).expect(401);
    await request(ctx.http)
      .post('/webhooks/git/00000000-0000-4000-8000-000000000000')
      .send(body)
      .expect(401);
    const after = await ctx.dataSource.query(
      'SELECT count(*)::int AS n FROM builds',
    );
    expect(after[0].n).toBe(before[0].n);
    await webhook({}, github('ping')).expect(204);
  });

  it('removes the instance when a push deletes its branch', async () => {
    await webhook(
      { ref: 'refs/heads/gitea', after: '0'.repeat(40), deleted: true },
      github(),
    ).expect(204);
    const [instance] = await ctx.dataSource.query(
      `SELECT i.id, i.status FROM instances i JOIN branches b ON b.id = i.branch_id WHERE b.name = 'gitea'`,
    );
    expect(instance.status).toBe('removing');
    const jobs = await queue.getJobs(['waiting', 'delayed', 'prioritized']);
    const removal = jobs.find(
      (j) => j.name === 'instance.remove' && j.data.instanceId === instance.id,
    );
    expect(Object.keys(removal?.data ?? {}).sort()).toEqual([
      'instanceId',
      'runId',
    ]);
  });

  it('lets owners and admins build by hand, not developers or outsiders', async () => {
    await request(ctx.http)
      .post(projects(`/${project.id}/branches/feature%2Flogin/builds`))
      .set('Cookie', owner)
      .expect(202);
    await request(ctx.http)
      .post(projects(`/${project.id}/branches/main/builds`))
      .set('Cookie', admin)
      .expect(202);
    await request(ctx.http)
      .post(projects(`/${project.id}/branches/main/builds`))
      .set('Cookie', developer)
      .expect(403);
    await request(ctx.http)
      .get(projects(`/${project.id}`))
      .set('Cookie', developer)
      .expect(200);
    await request(ctx.http)
      .post(projects(`/${project.id}/branches/main/builds`))
      .set('Cookie', outsider)
      .expect(404);
    await request(ctx.http)
      .post(projects(`/${project.id}/branches/-x/builds`))
      .set('Cookie', owner)
      .expect(404);
    const login = await latestBuild('feature/login');
    expect(login).toMatchObject({
      branch: 'feature/login',
      trigger: 'manual',
      commit: null,
    });
  });

  it('never gives two instances on one server the same port', async () => {
    await Promise.all(
      ['p1', 'p2', 'p3', 'p4', 'p5'].map((b) =>
        request(ctx.http)
          .post(projects(`/${project.id}/branches/${b}/builds`))
          .set('Cookie', owner)
          .expect(202),
      ),
    );
    const rows: { http_port: number; gevent_port: number }[] =
      await ctx.dataSource.query(
        'SELECT http_port, gevent_port FROM instances WHERE server_id = $1',
        [serverId],
      );
    const ports = rows.flatMap((r) => [r.http_port, r.gevent_port]);
    expect(new Set(ports).size).toBe(ports.length);
    expect(Math.min(...rows.map((r) => r.http_port))).toBe(8100);
  });

  it('returns only the log after logOffset, and its total length', async () => {
    const build = await latestBuild('main');
    await ctx.dataSource.query(
      `UPDATE runs SET log = 'line one\nline two\n' WHERE id = $1`,
      [build.runId],
    );
    const res = await request(ctx.http)
      .get(projects(`/${project.id}/builds/${build.id}?logOffset=9`))
      .set('Cookie', owner)
      .expect(200);
    expect(res.body).toMatchObject({ log: 'line two\n', logLength: 18 });
    const run = await request(ctx.http)
      .get(
        `/teams/${teamId}/servers/${serverId}/runs/${build.runId}?logOffset=18`,
      )
      .set('Cookie', owner)
      .expect(200);
    expect(run.body).toMatchObject({ log: '', logLength: 18 });
  });

  it("says what a successful deploy did to the database, from the run's result", async () => {
    const build = await latestBuild('main');
    const read = async () =>
      (
        await request(ctx.http)
          .get(projects(`/${project.id}/builds/${build.id}`))
          .set('Cookie', owner)
          .expect(200)
      ).body.database;
    expect(await read()).toBeNull();
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success', result = '{"database": "copied"}' WHERE id = $1`,
      [build.runId],
    );
    expect(await read()).toBe('copied');
    await ctx.dataSource.query(
      `UPDATE runs SET result = '{"database": "something else"}' WHERE id = $1`,
      [build.runId],
    );
    expect(await read()).toBeNull();
  });

  it('refuses to delete a project with instances, or the server it uses', async () => {
    await request(ctx.http)
      .delete(projects(`/${project.id}`))
      .set('Cookie', owner)
      .expect(409);
    await request(ctx.http)
      .delete(`/teams/${teamId}/servers/${serverId}`)
      .set('Cookie', owner)
      .expect(409);
  });

  const branchOf = async (name: string, projectId = project.id) =>
    (
      await request(ctx.http)
        .get(projects(`/${projectId}`))
        .set('Cookie', developer)
        .expect(200)
    ).body.branches.find((b: { name: string }) => b.name === name);

  it('a running build reports its current step', async () => {
    const queued = (
      await request(ctx.http)
        .post(projects(`/${project.id}/branches/steps/builds`))
        .set('Cookie', owner)
        .expect(202)
    ).body;
    expect(queued.currentStep).toBeNull();
    await ctx.dataSource.query(
      `UPDATE runs SET status = 'running', log = $2 WHERE id = $1`,
      [
        queued.runId,
        [
          'PLAY [Deploy an Odoo instance] ***',
          'TASK [Gathering Facts] ***',
          'ok: [testserver]',
          'TASK [odoo_instance : Install the Python packages of Odoo and the repository] ***',
          '',
        ].join('\n'),
      ],
    );
    const step = 'Install the Python packages of Odoo and the repository';
    const shown = await request(ctx.http)
      .get(projects(`/${project.id}/builds/${queued.id}`))
      .set('Cookie', developer)
      .expect(200);
    expect(shown.body.currentStep).toBe(step);
    expect((await latestBuild('steps')).currentStep).toBe(step);
    expect((await branchOf('steps')).latestBuild.currentStep).toBe(step);

    await ctx.dataSource.query(
      `UPDATE runs SET status = 'success' WHERE id = $1`,
      [queued.runId],
    );
    expect((await latestBuild('steps')).currentStep).toBeNull();
  });

  it("the project's branches carry memory, its limit and the last backup", async () => {
    const { instance } = await branchOf('main');
    expect(instance).toMatchObject({
      memoryUsed: null,
      memoryLimit: 2147483648,
      lastBackupAt: null,
    });

    const reading = (
      instanceId: string | null,
      minutesAgo: number,
      bytes = 1,
    ) =>
      ctx.dataSource.query(
        `INSERT INTO metrics (server_id, instance_id, at, memory_used)
         VALUES ($1, $2, now() - make_interval(mins => $3), $4)`,
        [serverId, instanceId, minutesAgo, bytes],
      );
    await reading(instance.id, 10, 111); // older than 5 minutes
    expect((await branchOf('main')).instance.memoryUsed).toBeNull();
    await reading(instance.id, 3, 500_000_000);
    await reading(instance.id, 1, 612_000_000);
    await reading(null, 0, 999); // the server's own reading
    await reading((await branchOf('p1')).instance.id, 0, 777);
    expect((await branchOf('main')).instance.memoryUsed).toBe(612_000_000);

    const backup = async (status: string, hoursAgo: number): Promise<Date> =>
      (
        await ctx.dataSource.query(
          `INSERT INTO backups (team_id, instance_id, source_instance_id, source_hostname, project_id, kind, key, status, created_at)
           VALUES ($1, $2, $2, $3, $4, 'manual', $5, $6, now() - make_interval(hours => $7))
           RETURNING created_at`,
          [
            teamId,
            instance.id,
            instance.hostname,
            project.id,
            `test/${status}-${hoursAgo}`,
            status,
            hoursAgo,
          ],
        )
      )[0].created_at;
    await backup('success', 30);
    const last = await backup('success', 2);
    await backup('failed', 1);
    await backup('running', 0);
    expect(new Date((await branchOf('main')).instance.lastBackupAt)).toEqual(
      last,
    );
  });

  it('the instance endpoint returns its header data, 404 for another team', async () => {
    const main = await branchOf('main');
    const instanceUrl = (team: string, id: string) =>
      `/teams/${team}/instances/${id}`;
    const res = await request(ctx.http)
      .get(instanceUrl(teamId, main.instance.id))
      .set('Cookie', developer)
      .expect(200);
    expect(res.body).toEqual({
      ...main.instance,
      stage: 'development',
      branch: 'main',
      projectId: project.id,
      projectName: 'Acme Addons',
      serverName: 'Box',
      odooVersion: '17.0',
      pythonVersion: '3.10',
      database: `zill_${main.instance.id}`,
      currentBuild: main.latestBuild,
    });
    expect(res.body.memoryUsed).toBe(612_000_000);

    const eighteen = (
      await request(ctx.http)
        .post(projects())
        .set('Cookie', owner)
        .send({
          name: 'Eighteen',
          gitUrl: 'git@testserver:/srv/git/sample_addons.git',
          odooVersion: '18.0',
          serverId,
        })
        .expect(201)
    ).body;
    await request(ctx.http)
      .post(projects(`/${eighteen.id}/branches/main/builds`))
      .set('Cookie', owner)
      .expect(202);
    const newer = (await branchOf('main', eighteen.id)).instance;
    expect(
      (
        await request(ctx.http)
          .get(instanceUrl(teamId, newer.id))
          .set('Cookie', owner)
          .expect(200)
      ).body,
    ).toMatchObject({
      pythonVersion: '3.12',
      memoryUsed: null,
      lastBackupAt: null,
      currentBuild: { status: 'queued', currentStep: null },
    });

    const third = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Third' })
        .expect(201)
    ).body.id;
    await request(ctx.http)
      .get(instanceUrl(third, main.instance.id))
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http)
      .get(instanceUrl(teamId, main.instance.id))
      .set('Cookie', outsider)
      .expect(404);
    for (const id of ['zzzzzzzz', 'Not-An-Id'])
      await request(ctx.http)
        .get(instanceUrl(teamId, id))
        .set('Cookie', owner)
        .expect(404);
  });

  it('PATCH renames a project and changes its repository, keeps its slug, refuses developers', async () => {
    const path = projects(`/${project.id}`);
    const before = (await request(ctx.http).get(path).set('Cookie', owner))
      .body;
    const hostnames = (p: { branches: { instance: { hostname: string } }[] }) =>
      p.branches.map((branch) => branch.instance?.hostname);

    await request(ctx.http)
      .patch(path)
      .set('Cookie', developer)
      .send({ name: 'By a developer' })
      .expect(403);
    await request(ctx.http)
      .patch(path)
      .set('Cookie', outsider)
      .send({ name: 'By an outsider' })
      .expect(404);
    for (const body of [
      { name: '' },
      { name: 'x'.repeat(65) },
      { gitUrl: 'not a repository' },
      { gitUrl: '--upload-pack=touch /tmp/x' },
      { slug: 'other' },
      { odooVersion: '18.0' },
    ])
      await request(ctx.http)
        .patch(path)
        .set('Cookie', owner)
        .send(body)
        .expect(400);
    await request(ctx.http)
      .patch(path)
      .set('Cookie', owner)
      .send({ name: 'eighteen' })
      .expect(409);
    await request(ctx.http)
      .patch(path)
      .set('Cookie', owner)
      .send({ name: 'Acme Addons' })
      .expect(200);

    const res = await request(ctx.http)
      .patch(path)
      .set('Cookie', admin)
      .send({
        name: '  Acme Renamed ',
        gitUrl: 'https://example.com/acme/addons.git',
      })
      .expect(200);
    expect(res.body).toMatchObject({
      id: project.id,
      name: 'Acme Renamed',
      slug: 'acme-addons',
      gitUrl: 'https://example.com/acme/addons.git',
      odooVersion: '17.0',
      deployKey: before.deployKey,
      webhookUrl: before.webhookUrl,
    });
    expect(hostnames(res.body)).toEqual(hostnames(before));
    expect(res.text).not.toContain(project.webhookSecret);
    const [row] = await ctx.dataSource.query(
      'SELECT name, slug, git_url FROM projects WHERE id = $1',
      [project.id],
    );
    expect(row).toEqual({
      name: 'Acme Renamed',
      slug: 'acme-addons',
      git_url: 'https://example.com/acme/addons.git',
    });

    // Neither its new name nor the one its slug came from can be taken.
    for (const name of ['acme renamed', 'Acme Addons'])
      await request(ctx.http)
        .post(projects())
        .set('Cookie', owner)
        .send({
          name,
          gitUrl: 'https://example.com/acme/other.git',
          odooVersion: '17.0',
          serverId,
        })
        .expect(409);
  });
});
