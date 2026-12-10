import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { ENGINE_QUEUE } from '../src/engine/engine.module.js';
import { INSTANCE_CONFIGURE } from '../src/engine/jobs.js';
import { SecretBox } from '../src/modules/secrets/secret-box.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Workers are off in tests (test-env.ts): queued configure jobs stay queued,
// and the tests end versions the way the engine would.
const password = 'a long enough password';
const CONF =
  '; Mail\nsmtp_server = smtp.example.test\nsmtp_password = x\nworkers = 2\n';

interface Version {
  id: string;
  status: string;
  text: string;
  runId: string | null;
  error: string | null;
  createdBy: { id: string; name: string } | null;
}

describe('settings files: odoo.conf and requirements.txt with versions', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let queue: Queue;
  let owner: string;
  let admin: string;
  let developer: string;
  let outsider: string;
  let teamId: string;
  let otherTeamId: string;
  let shop: string; // production
  let staging: string;
  let fresh: string; // no database yet
  let foreign: string; // another team's
  let firstVersion: string;

  const api = (instanceId: string, path: string, team = teamId) =>
    `/teams/${team}/instances/${instanceId}/settings/${path}`;
  const sql = (query: string, params: unknown[] = []) =>
    ctx.dataSource.query(query, params) as Promise<Record<string, unknown>[]>;
  const read = (instanceId: string, path: string, cookie = owner) =>
    request(ctx.http).get(api(instanceId, path)).set('Cookie', cookie);
  const save = (
    instanceId: string,
    path: string,
    body: object,
    cookie = admin,
  ) =>
    request(ctx.http)
      .put(api(instanceId, path))
      .set('Cookie', cookie)
      .send(body);
  const versionsOf = (instanceId: string, path: string, cookie = owner) =>
    request(ctx.http)
      .get(`${api(instanceId, path)}/versions`)
      .set('Cookie', cookie);
  /** What the engine leaves after a run: the run's status and the version's. */
  const end = async (versionId: string, ok: boolean, error?: string) => {
    await sql(
      `UPDATE runs SET status = $2 WHERE id = (SELECT run_id FROM settings_versions WHERE id = $1)`,
      [versionId, ok ? 'success' : 'failed'],
    );
    await sql(
      `UPDATE settings_versions SET status = $2, error = $3 WHERE id = $1`,
      [versionId, ok ? 'applied' : 'failed', ok ? null : (error ?? 'boom')],
    );
  };
  const count = async (table: string) =>
    (await sql(`SELECT count(*)::int AS n FROM ${table}`))[0].n as number;
  /** An instance whose creation succeeded: it has a database. */
  const instance = async (
    team: string,
    name: string,
    body: object = {},
    deployed = true,
  ) => {
    const [server] = await sql('SELECT id FROM servers WHERE team_id = $1', [
      team,
    ]);
    const { id } = (
      await request(ctx.http)
        .post(`/teams/${team}/instances`)
        .set('Cookie', owner)
        .send({ name, odooVersion: '17.0', serverId: server.id, ...body })
        .expect(201)
    ).body.instance as { id: string };
    if (deployed) {
      await sql(
        `UPDATE runs SET status = 'success' WHERE id IN (SELECT run_id FROM updates WHERE instance_id = $1)`,
        [id],
      );
      await sql(
        `UPDATE instances SET status = 'running', current_update_id =
           (SELECT id FROM updates WHERE instance_id = $1) WHERE id = $1`,
        [id],
      );
    }
    return id;
  };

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
      const server = (
        await request(ctx.http)
          .post(`/teams/${id}/servers`)
          .set('Cookie', owner)
          .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
      ).body.id as string;
      await sql(`UPDATE servers SET status = 'ready' WHERE id = $1`, [server]);
      return id;
    };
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

    shop = await instance(teamId, 'shop', { production: true });
    staging = await instance(teamId, 'staging');
    fresh = await instance(teamId, 'fresh', {}, false);
    foreign = await instance(otherTeamId, 'theirs');
    await sql(`UPDATE instances SET managed_conf = $2 WHERE id = $1`, [
      shop,
      '; Managed by Zillsh\n[options]\nadmin_passwd = ********\nworkers = 0',
    ]);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('starts empty, with the managed lines and the repositories beside it', async () => {
    expect((await read(shop, 'odoo-conf').expect(200)).body).toEqual({
      kind: 'odoo-conf',
      managed:
        '; Managed by Zillsh\n[options]\nadmin_passwd = ********\nworkers = 0',
      text: '',
      versionId: null,
      pending: null,
      lastFailed: null,
      repositories: null,
    });
    const attached = (
      await request(ctx.http)
        .post(`/teams/${teamId}/instances/${shop}/repositories`)
        .set('Cookie', owner)
        .send({
          url: 'git@testserver:/srv/git/sample_addons.git',
          branch: 'main',
        })
        .expect(201)
    ).body as { id: string };
    await sql(
      `UPDATE repositories SET requirements = 'tabulate==0.9.0' WHERE id = $1`,
      [attached.id],
    );
    expect((await read(shop, 'requirements').expect(200)).body).toEqual({
      kind: 'requirements',
      managed: null,
      text: '',
      versionId: null,
      pending: null,
      lastFailed: null,
      repositories: [
        {
          id: attached.id,
          name: 'srv/git/sample_addons',
          kind: 'addons',
          requirements: 'tabulate==0.9.0',
        },
      ],
    });
    await read(shop, 'nginx-conf').expect(404);
  });

  it('lets an admin save on production: 202, a pending version, ids only in the job, the text encrypted', async () => {
    const res = await save(shop, 'odoo-conf', {
      text: CONF,
      basedOn: null,
    }).expect(202);
    const { version, runId } = res.body as { version: Version; runId: string };
    firstVersion = version.id;
    expect(version).toMatchObject({
      status: 'pending',
      text: CONF,
      runId,
      error: null,
      createdBy: { name: 'admin@example.test' },
    });

    const job = await queue.getJob(runId);
    expect(job?.name).toBe(INSTANCE_CONFIGURE);
    expect(job?.data).toEqual({ versionId: version.id, runId });
    const [run] = await sql('SELECT playbook, status FROM runs WHERE id = $1', [
      runId,
    ]);
    expect(run).toEqual({ playbook: 'instance_configure', status: 'queued' });

    // Encrypted at rest: neither the text nor a value of it is in the row.
    const [row] = await sql(
      'SELECT text FROM settings_versions WHERE id = $1',
      [version.id],
    );
    expect(row.text).toMatch(/^v1\./);
    expect(
      JSON.stringify(await sql('SELECT * FROM settings_versions')),
    ).not.toMatch(/smtp\.example\.test|workers/);
    expect(ctx.app.get(SecretBox).decrypt(row.text as string)).toBe(CONF);

    const [activity] = await sql(
      `SELECT kind, message, link FROM activities WHERE instance_id = $1 AND kind LIKE 'settings.%'`,
      [shop],
    );
    expect(activity).toEqual({
      kind: 'settings.queued',
      message: 'Change to odoo.conf of shop queued',
      link: `/teams/${teamId}/instances/${shop}/settings`,
    });
    expect((await read(shop, 'odoo-conf').expect(200)).body).toMatchObject({
      text: '',
      versionId: null,
      pending: { versionId: version.id, runId },
    });
  });

  it('answers 409 while anything runs on the instance', async () => {
    let res = await save(shop, 'requirements', {
      text: 'tabulate==0.9.0\n',
      basedOn: null,
    }).expect(409);
    expect(res.body.code).toBe('busy');
    expect(res.body.message).toMatch(/running on this instance/);
    await end(firstVersion, true);

    // An update queued counts too.
    await request(ctx.http)
      .post(`/teams/${teamId}/instances/${staging}/updates`)
      .set('Cookie', owner)
      .send({})
      .expect(202);
    res = await save(staging, 'odoo-conf', {
      text: 'workers = 2\n',
      basedOn: null,
    }).expect(409);
    expect(res.body.code).toBe('busy');
    expect(res.body.message).toMatch(/running on this instance/);
    await sql(
      `UPDATE runs SET status = 'success' WHERE id IN (SELECT run_id FROM updates WHERE instance_id = $1)`,
      [staging],
    );
  });

  it('shows developers odoo.conf with secrets masked, in the file and its versions, and refuses their saves', async () => {
    const file = (await read(shop, 'odoo-conf', developer).expect(200)).body;
    expect(file).toMatchObject({
      text: '; Mail\nsmtp_server = smtp.example.test\nsmtp_password = ********\nworkers = 2\n',
      versionId: firstVersion,
      pending: null,
    });
    expect(JSON.stringify(file)).not.toContain('smtp_password = x');
    const versions = (
      await versionsOf(shop, 'odoo-conf', developer).expect(200)
    ).body as Version[];
    expect(versions.map((v) => v.text)).toEqual([file.text]);

    // Owners and admins read it in clear.
    expect((await read(shop, 'odoo-conf', admin).expect(200)).body.text).toBe(
      CONF,
    );
    const runs = await count('runs');
    await save(
      shop,
      'odoo-conf',
      { text: 'workers = 3\n', basedOn: firstVersion },
      developer,
    ).expect(403);
    await save(
      staging,
      'requirements',
      { text: 'tabulate\n', basedOn: null },
      developer,
    ).expect(403);
    expect(await count('runs')).toBe(runs);
  });

  it('refuses a stale basedOn with 409, so two editors never overwrite each other', async () => {
    const runs = await count('runs');
    for (const basedOn of [null, '00000000-0000-4000-8000-000000000000']) {
      const res = await save(shop, 'odoo-conf', {
        text: 'workers = 3\n',
        basedOn,
      }).expect(409);
      expect(res.body.code).toBe('conflict');
      expect(res.body.message).toMatch(/changed since you opened it/);
    }
    await save(shop, 'odoo-conf', { text: 'workers = 3\n' }).expect(400);
    expect(await count('runs')).toBe(runs);
  });

  it('refuses an invalid file with 400, naming each line and key but never a value', async () => {
    const runs = await count('runs');
    const res = await save(shop, 'odoo-conf', {
      text: 'workers = 2\ndb_name = hunter2\n  indented = x\nlimit_time_real = abc\n',
      basedOn: firstVersion,
    }).expect(400);
    expect(res.body.errors).toEqual([
      { line: 2, key: 'db_name', message: 'db_name is managed by Zillsh' },
      {
        line: 3,
        message: 'An option must start at the beginning of the line',
      },
      {
        line: 4,
        key: 'limit_time_real',
        message: 'limit_time_real must be a whole number of 0 or more',
      },
    ]);
    expect(res.body.message).toEqual([
      'Line 2: db_name is managed by Zillsh',
      'Line 3: An option must start at the beginning of the line',
      'Line 4: limit_time_real must be a whole number of 0 or more',
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|abc/);

    const bad = await save(shop, 'requirements', {
      text: '# reports\n-e git+https://user:pw@example.test/x.git\n',
      basedOn: null,
    }).expect(400);
    expect(bad.body.errors).toEqual([
      { line: 2, message: expect.stringMatching(/^Must be a package name/) },
    ]);
    expect(JSON.stringify(bad.body)).not.toContain('pw@');
    expect(await count('runs')).toBe(runs);
  });

  it('answers 200 without a run for unchanged text', async () => {
    const runs = await count('runs');
    const res = await save(shop, 'odoo-conf', {
      text: CONF,
      basedOn: firstVersion,
    }).expect(200);
    expect(res.body).toEqual({ version: null, runId: null });
    expect(await count('runs')).toBe(runs);
  });

  it('restores an older version by saving its text again', async () => {
    const second = (
      await save(
        shop,
        'odoo-conf',
        { text: 'workers = 4\n', basedOn: firstVersion },
        owner,
      ).expect(202)
    ).body.version as Version;
    await end(second.id, true);
    expect((await read(shop, 'odoo-conf').expect(200)).body).toMatchObject({
      text: 'workers = 4\n',
      versionId: second.id,
    });

    const history = (await versionsOf(shop, 'odoo-conf').expect(200))
      .body as Version[];
    expect(history.map((v) => [v.id, v.status])).toEqual([
      [second.id, 'applied'],
      [firstVersion, 'applied'],
    ]);
    const restored = (
      await save(shop, 'odoo-conf', {
        text: history[1].text,
        basedOn: second.id,
      }).expect(202)
    ).body.version as Version;
    expect(restored.text).toBe(CONF);
    await end(restored.id, true);
    expect((await read(shop, 'odoo-conf').expect(200)).body).toMatchObject({
      text: CONF,
      versionId: restored.id,
      lastFailed: null,
    });
    const page = await request(ctx.http)
      .get(`${api(shop, 'odoo-conf')}/versions?limit=2`)
      .set('Cookie', owner)
      .expect(200);
    expect(page.headers['x-total-count']).toBe('3');
    expect(page.body.map((v: Version) => v.id)).toEqual([
      restored.id,
      second.id,
    ]);
    await request(ctx.http)
      .get(`${api(shop, 'odoo-conf')}/versions?q=x`)
      .set('Cookie', owner)
      .expect(400);
  });

  it('shows the latest failure while it is newer than the applied file', async () => {
    const [{ id: current }] = (await versionsOf(shop, 'odoo-conf').expect(200))
      .body as Version[];
    const failing = (
      await save(shop, 'odoo-conf', {
        text: 'workers = 5\n',
        basedOn: current,
      }).expect(202)
    ).body as { version: Version; runId: string };
    await end(failing.version.id, false, 'Odoo did not answer on port 8100');
    expect((await read(shop, 'odoo-conf').expect(200)).body).toMatchObject({
      text: CONF,
      versionId: current,
      pending: null,
      lastFailed: {
        versionId: failing.version.id,
        runId: failing.runId,
        error: 'Odoo did not answer on port 8100',
      },
    });
    const next = (
      await save(shop, 'odoo-conf', {
        text: 'workers = 2\n',
        basedOn: current,
      }).expect(202)
    ).body.version as Version;
    await end(next.id, true);
    expect(
      (await read(shop, 'odoo-conf').expect(200)).body.lastFailed,
    ).toBeNull();
  });

  it('saves smtp_* lines off production, and requirements on their own', async () => {
    const conf = (
      await save(staging, 'odoo-conf', {
        text: 'smtp_server = smtp.example.test\n',
        basedOn: null,
      }).expect(202)
    ).body.version as Version;
    await end(conf.id, true);
    const requirements = (
      await save(staging, 'requirements', {
        text: '# reports\ntabulate==0.9.0\n',
        basedOn: null,
      }).expect(202)
    ).body.version as Version;
    await end(requirements.id, true);
    expect(
      (await read(staging, 'requirements').expect(200)).body,
    ).toMatchObject({
      text: '# reports\ntabulate==0.9.0\n',
      versionId: requirements.id,
    });
    // Requirements are stored plain.
    const [row] = await sql(
      'SELECT text FROM settings_versions WHERE id = $1',
      [requirements.id],
    );
    expect(row.text).toBe('# reports\ntabulate==0.9.0\n');
  });

  it('waits for a database', async () => {
    const res = await save(fresh, 'odoo-conf', {
      text: 'workers = 2\n',
      basedOn: null,
    }).expect(409);
    expect(res.body.code).toBe('no_database');
    expect(res.body.message).toMatch(/no database yet/);
  });

  it("answers 404 for another team's instance, whatever the role", async () => {
    await read(foreign, 'odoo-conf').expect(404);
    await versionsOf(foreign, 'requirements').expect(404);
    await save(
      foreign,
      'odoo-conf',
      { text: 'workers = 2\n', basedOn: null },
      owner,
    ).expect(404);
    // Its own team's path, by someone outside our team.
    await request(ctx.http)
      .get(api(shop, 'odoo-conf'))
      .set('Cookie', outsider)
      .expect(404);
    await request(ctx.http)
      .put(api(shop, 'odoo-conf'))
      .set('Cookie', outsider)
      .send({ text: 'workers = 2\n', basedOn: null })
      .expect(404);
    // Our instance under the other team's path.
    await request(ctx.http)
      .get(api(shop, 'odoo-conf', otherTeamId))
      .set('Cookie', outsider)
      .expect(404);
    expect(
      (
        await request(ctx.http)
          .get(api(foreign, 'odoo-conf', otherTeamId))
          .set('Cookie', outsider)
          .expect(200)
      ).body.text,
    ).toBe('');
  });

  it('deletes the files with their instance', async () => {
    const before = await count('settings_versions');
    expect(before).toBeGreaterThan(0);
    await sql('DELETE FROM instances WHERE id = $1', [staging]);
    expect(await count('settings_versions')).toBeLessThan(before);
    expect(
      await sql('SELECT 1 FROM settings_versions WHERE instance_id = $1', [
        staging,
      ]),
    ).toEqual([]);
  });
});
