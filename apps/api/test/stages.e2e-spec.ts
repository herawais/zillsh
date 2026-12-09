import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests (test-env.ts), so queued jobs stay queued.
const password = 'a long enough password';

describe('branch stages', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let teamId: string;
  let project: { id: string; webhookSecret: string };

  const branch = (name: string) =>
    `/teams/${teamId}/projects/${project.id}/branches/${name}`;
  const setStage = (name: string, stage: string, cookie = owner) =>
    request(ctx.http).patch(branch(name)).set('Cookie', cookie).send({ stage });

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
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' });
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
    const serverId = (
      await request(ctx.http)
        .post(`/teams/${teamId}/servers`)
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
    project = (
      await request(ctx.http)
        .post(`/teams/${teamId}/projects`)
        .set('Cookie', owner)
        .send({
          name: 'Addons',
          gitUrl: 'git@testserver:/srv/git/sample_addons.git',
          odooVersion: '17.0',
          serverId,
        })
    ).body;
    for (const name of ['main', 'staging', 'feature'])
      await request(ctx.http)
        .post(`${branch(name)}/builds`)
        .set('Cookie', owner)
        .expect(202);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('lets an owner choose one production branch and a staging branch', async () => {
    const res = await setStage('main', 'production').expect(200);
    expect(res.body).toMatchObject({ name: 'main', stage: 'production' });
    await setStage('staging', 'staging').expect(200);
    await setStage('feature', 'production').expect(409);

    const shown = await request(ctx.http)
      .get(`/teams/${teamId}/projects/${project.id}`)
      .set('Cookie', owner);
    const stages = Object.fromEntries(
      shown.body.branches.map((b: { name: string; stage: string }) => [
        b.name,
        b.stage,
      ]),
    );
    expect(stages).toEqual({
      feature: 'development',
      main: 'production',
      staging: 'staging',
    });
  });

  it('keeps production in owners hands', async () => {
    await setStage('feature', 'staging', admin).expect(200);
    await setStage('feature', 'production', admin).expect(403);
    await setStage('main', 'development', admin).expect(403);
    await request(ctx.http)
      .delete(branch('main'))
      .set('Cookie', admin)
      .expect(403);
    await request(ctx.http)
      .delete(`/teams/${teamId}/projects/${project.id}`)
      .set('Cookie', admin)
      .expect(403);
  });

  it('refuses every stage change from a developer', async () => {
    for (const stage of ['development', 'staging', 'production'])
      await setStage('feature', stage, developer).expect(403);
  });

  it('never removes the production instance for a push deleting its branch', async () => {
    const raw = JSON.stringify({
      ref: 'refs/heads/main',
      after: '0'.repeat(40),
      deleted: true,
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

    const [instance] = await ctx.dataSource.query(
      `SELECT i.status FROM instances i JOIN branches b ON b.id = i.branch_id WHERE b.name = 'main'`,
    );
    expect(instance.status).toBe('deploying'); // untouched: not 'removing'
    const jobs = await queue.getJobs(['waiting', 'delayed', 'prioritized']);
    expect(jobs.some((j) => j.name === 'instance.remove')).toBe(false);
  });
});
