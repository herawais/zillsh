import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { lookup } from 'node:dns/promises';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  createTestApp,
  resetDatabase,
  sessionCookie,
} from '../../../test/app.js';
import { SETUP_TOKEN } from '../../../test/test-env.js';
import { testServer as target, viaNginx } from '../../../test/testserver.js';
import { loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import type { LiveEvent } from '../../modules/activity/kinds.js';
import { LiveEvents } from '../../modules/activity/live-events.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { INSTANCE_CONFIGURE, SERVER_BOOTSTRAP } from '../jobs.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { EngineWorkersModule } from './engine-workers.module.js';
import { StaleRuns } from './stale-runs.js';

// An instance's odoo.conf and requirements.txt, end to end on the compose test
// server (T-068): the API stores versions and queues, this file's own workers
// run instance_configure and instance_deploy. Start the server first:
//   docker compose -f compose.dev.yml up -d --wait testserver
// The instance has no repository, so the instance's own requirements are the
// only ones naming tabulate (the fixture repository's requirements.txt does).
const MINUTE = 60_000;
const password = 'a long enough password';
const SOON = { timeout: 10_000, interval: 200 };
const PROBE = "{{ lookup('pipe','id') }}";
const CONF = [
  '; Two workers, so websockets go to the gevent port',
  'workers = 2',
  '',
  '# Real mail, once the instance is production',
  'smtp_server = smtp.example.test',
  '',
].join('\n');

type RunRow = {
  status: string;
  log: string;
  result: Record<string, unknown> | null;
};
type SettingsFile = {
  text: string;
  managed: string | null;
  versionId: string | null;
  pending: { versionId: string; runId: string | null } | null;
  lastFailed: { versionId: string; runId: string | null; error: string } | null;
};

describe('instance settings files on the server', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;
  let serverId: string;
  const events: LiveEvent[] = [];
  let unsubscribe: (() => Promise<void>) | undefined;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const onServer = async (script: string) => {
    const result = await new SshExec().run(target, ['sh', '-c', script], {
      timeoutMs: 60_000,
    });
    expect(result.exitCode, result.stderr).toBe(0);
    return result.stdout;
  };
  const home = (id: string) => `/opt/zill/instances/${id}`;
  const odooConf = (id: string) =>
    onServer(`sudo -n cat ${home(id)}/odoo.conf`);
  const extras = (id: string) =>
    onServer(`sudo -n cat ${home(id)}/extra-requirements.txt`);
  /** tabulate's version in the instance's venv, or null when it is not installed. */
  const tabulate = async (id: string) => {
    const result = await new SshExec().run(target, [
      'sudo',
      '-n',
      '-u',
      `zill_${id}`,
      `${home(id)}/venv/bin/python`,
      '-c',
      'import tabulate; print(tabulate.__version__)',
    ]);
    return result.exitCode === 0 ? result.stdout.trim() : null;
  };
  const settled = async (runId: string, minutes: number): Promise<RunRow> => {
    // performance.now(): a wall clock jumps when the machine wakes from sleep.
    const deadline = performance.now() + minutes * MINUTE;
    let row: RunRow;
    do {
      await new Promise((r) => setTimeout(r, 1000));
      [row] = await db.query(
        'SELECT status, log, result FROM runs WHERE id = $1',
        [runId],
      );
    } while (
      ['queued', 'running'].includes(row.status) &&
      performance.now() < deadline
    );
    return row;
  };
  const succeeded = async (runId: string, minutes: number) => {
    const row = await settled(runId, minutes);
    expect(row.status, row.log.slice(-3000)).toBe('success');
    return row;
  };
  const file = async (id: string, kind: 'odoo-conf' | 'requirements') =>
    (
      await request(ctx.http)
        .get(team(`/instances/${id}/settings/${kind}`))
        .set('Cookie', owner)
        .expect(200)
    ).body as SettingsFile;
  /** Saves a file through the API and waits for its run. */
  const save = async (
    id: string,
    kind: 'odoo-conf' | 'requirements',
    text: string,
  ) => {
    const { versionId } = await file(id, kind);
    const saved = (
      await request(ctx.http)
        .put(team(`/instances/${id}/settings/${kind}`))
        .set('Cookie', owner)
        .send({ text, basedOn: versionId })
        .expect(202)
    ).body as { version: { id: string }; runId: string };
    return { ...saved, run: await settled(saved.runId, 8) };
  };
  /**
   * Queues a version as the API would, but with a text the API refuses: the
   * engine and the playbook must cope with it too.
   */
  const configureBehindTheApi = async (id: string, text: string) => {
    const [{ id: runId }] = await db.query(
      `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'instance_configure', 'queued') RETURNING id`,
      [serverId],
    );
    const [{ id: versionId }] = await db.query(
      `INSERT INTO settings_versions (instance_id, kind, text, status, run_id)
       VALUES ($1, 'odoo_conf', $2, 'pending', $3) RETURNING id`,
      [id, workers.get(SecretBox).encrypt(text), runId],
    );
    await queue.add(INSTANCE_CONFIGURE, { versionId, runId }, { jobId: runId });
    return { versionId: versionId as string, runId: runId as string };
  };
  const versionRow = async (versionId: string) =>
    (
      await db.query(
        'SELECT status, error FROM settings_versions WHERE id = $1',
        [versionId],
      )
    )[0] as { status: string; error: string | null };
  const settingsChanges = (id: string) =>
    events.filter(
      (e) =>
        e.type === 'changed' && e.kind === 'settings' && e.instanceId === id,
    ).length;
  const settingsKinds = async (id: string) =>
    (
      (await db.query(
        `SELECT kind FROM activities WHERE instance_id = $1 AND kind LIKE 'settings.%' ORDER BY id`,
        [id],
      )) as { kind: string }[]
    ).map((a) => a.kind);

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    // A run that crashed may have left instances running: their ports would answer for ours.
    await onServer("sudo -n systemctl stop 'zill-odoo@*' 2>/dev/null; true");
    ctx = await createTestApp();
    db = ctx.dataSource;
    await resetDatabase(db);
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await queue.obliterate({ force: true });
    workers = await (
      await Test.createTestingModule({
        imports: [
          TypeOrmModule.forRootAsync({
            useFactory: () => databaseOptions(loadConfig().databaseUrl),
          }),
          EngineWorkersModule,
        ],
      }).compile()
    ).init();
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
    unsubscribe = await ctx.app
      .get(LiveEvents, { strict: false })
      .subscribe(teamId, (event) => events.push(event));
    await request(ctx.http)
      .patch(team(''))
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
    serverId = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
    // The test server trusts the compose key, not the one Zillsh generated.
    await db.query(
      `UPDATE servers SET private_key = $2, host_key = $3, status = 'ready' WHERE id = $1`,
      [
        serverId,
        workers.get(SecretBox).encrypt(target.privateKey),
        target.hostKey,
      ],
    );
    // Bootstrap (quick when already done), so this file runs on a fresh test server too.
    const [{ id: runId }] = await db.query(
      `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'queued') RETURNING id`,
      [serverId],
    );
    await queue.add(SERVER_BOOTSTRAP, { serverId, runId }, { jobId: runId });
    expect((await settled(runId, 10)).status).toBe('success');
  }, 12 * MINUTE);

  afterAll(async () => {
    await unsubscribe?.();
    await workers?.close();
    await ctx?.app.close();
  });

  it(
    'applies both files, keeps them through a failed run and later updates, and removes the instance',
    async () => {
      // A 17.0 instance without repositories, not production: mail is caught.
      const created = (
        await request(ctx.http)
          .post(team('/instances'))
          .set('Cookie', owner)
          .send({ name: 'conf', odooVersion: '17.0', serverId })
          .expect(201)
      ).body as {
        instance: { id: string; hostname: string };
        update: { runId: string };
      };
      const { id, hostname } = created.instance;
      await succeeded(created.update.runId, 25);
      expect(await file(id, 'odoo-conf')).toMatchObject({
        text: '',
        versionId: null,
        pending: null,
        lastFailed: null,
      });
      expect((await file(id, 'odoo-conf')).managed).toMatch(/^workers = 0$/m);

      // Criterion 3: workers = 2 with comments applies, and the file on the
      // server holds the comments. smtp_* stays stored but out of the file
      // while mail is caught (the playbook would refuse it).
      const changesBefore = settingsChanges(id);
      const first = await save(id, 'odoo-conf', CONF);
      expect(first.run.status, first.run.log.slice(-3000)).toBe('success');
      expect(await versionRow(first.version.id)).toEqual({
        status: 'applied',
        error: null,
      });
      await vi.waitFor(
        async () =>
          expect(await settingsKinds(id)).toEqual([
            'settings.queued',
            'settings.applied',
          ]),
        SOON,
      );
      // Open pages hear of the save, then of the outcome.
      expect(settingsChanges(id) - changesBefore).toBe(2);
      const applied = await file(id, 'odoo-conf');
      expect(applied).toMatchObject({
        text: CONF,
        versionId: first.version.id,
        pending: null,
      });
      // The text sets workers, so the managed lines leave Zillsh's out.
      expect(applied.managed).not.toMatch(/^workers = /m);
      expect(applied.managed).toContain('admin_passwd = ********');
      let conf = await odooConf(id);
      expect(conf).toContain(
        '; Two workers, so websockets go to the gevent port\n',
      );
      expect(conf).toContain('# Real mail, once the instance is production\n');
      expect(conf).toMatch(/^workers = 2$/m);
      expect(conf).not.toContain('smtp.example.test');
      // Prefork: the main process, 2 HTTP workers, cron workers and the gevent one.
      const processes = await onServer(
        `pgrep -u zill_${id} -f odoo-bin | wc -l`,
      );
      expect(Number(processes.trim())).toBeGreaterThanOrEqual(4);
      expect((await viaNginx(hostname)).status).toBe(200);
      expect(first.run.log).not.toContain('smtp.example.test');

      // !unsafe with the real playbook: a template reaches the playbook as
      // written, never rendered, and its check refuses braces before anything
      // changes, as the contract says. The API refuses them too, so it goes in
      // behind it.
      const probe = await configureBehindTheApi(
        id,
        `${CONF}x_probe = ${PROBE}\n`,
      );
      const probed = await settled(probe.runId, 5);
      expect(probed.status).toBe('failed');
      expect(probed.log).toMatch(
        /zill_odoo_conf line \d+: the value of x_probe must be one line/,
      );
      expect(probed.log).not.toMatch(/uid=\d+/);
      expect(probed.log).not.toContain(PROBE); // a message never repeats a value
      expect((await versionRow(probe.versionId)).status).toBe('failed');
      await vi.waitFor(
        async () =>
          expect((await settingsKinds(id)).at(-1)).toBe('settings.failed'),
        SOON,
      );
      expect(await odooConf(id)).not.toContain('x_probe');
      const current = (await file(id, 'odoo-conf')).versionId as string;
      expect(current).toBe(first.version.id);

      // Criterion 3: workers = abc. The API refuses it; behind it, Odoo
      // fails to start, the playbook rolls back, the version fails and the
      // applied text stays.
      const refused = await request(ctx.http)
        .put(team(`/instances/${id}/settings/odoo-conf`))
        .set('Cookie', owner)
        .send({ text: 'workers = abc\n', basedOn: current })
        .expect(400);
      expect(refused.body.errors).toEqual([
        {
          line: 1,
          key: 'workers',
          message: 'workers must be a whole number of 0 or more',
        },
      ]);
      const broken = await configureBehindTheApi(id, 'workers = abc\n');
      const failed = await settled(broken.runId, 8);
      expect(failed.status).toBe('failed');
      expect(failed.log).toContain('The previous settings were restored');
      await vi.waitFor(
        async () =>
          expect(
            (await settingsKinds(id)).filter((k) => k === 'settings.failed'),
          ).toHaveLength(2),
        SOON,
      );
      const afterFailure = await file(id, 'odoo-conf');
      expect(afterFailure).toMatchObject({
        text: CONF,
        versionId: current,
        pending: null,
        lastFailed: { versionId: broken.versionId, runId: broken.runId },
      });
      expect(afterFailure.lastFailed?.error).toMatch(
        /^Odoo did not answer on port \d+ with the new settings\. The previous settings were restored/,
      );
      expect(await odooConf(id)).toMatch(/^workers = 2$/m);
      expect((await viaNginx(hostname)).status).toBe(200);

      // Criterion 3: requirements install, and uninstall once removed.
      expect(await tabulate(id)).toBeNull();
      const added = await save(
        id,
        'requirements',
        '# For the reports\ntabulate==0.9.0\n',
      );
      expect(added.run.status, added.run.log.slice(-3000)).toBe('success');
      expect(await tabulate(id)).toBe('0.9.0');
      expect(await extras(id)).toBe('# For the reports\ntabulate==0.9.0\n');
      // The other file came along as applied (workers in Zillsh's place).
      const along = await odooConf(id);
      expect(along).toContain(
        '; Two workers, so websockets go to the gevent port\n',
      );
      expect(along).toMatch(/^workers = 2$/m);
      const removed = await save(id, 'requirements', '# For the reports\n');
      expect(removed.run.status, removed.run.log.slice(-3000)).toBe('success');
      expect(await tabulate(id)).toBeNull();
      expect((await viaNginx(hostname)).status).toBe(200);

      // A settings run a restart interrupted fails, and so does its version.
      const [{ id: interrupted }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status, started_at)
         VALUES ($1, 'instance_configure', 'running', now()) RETURNING id`,
        [serverId],
      );
      const [{ id: cutOff }] = await db.query(
        `INSERT INTO settings_versions (instance_id, kind, text, status, run_id)
         VALUES ($1, 'requirements', '', 'pending', $2) RETURNING id`,
        [id, interrupted],
      );
      await workers.get(StaleRuns).sweep();
      expect(await versionRow(cutOff)).toEqual({
        status: 'failed',
        error: 'Interrupted: Zillsh restarted during this run',
      });
      expect((await file(id, 'requirements')).text).toBe('# For the reports\n');
      // Only a cut-off bootstrap fails its server, whose readings go on (T-071).
      expect(
        await db.query('SELECT status FROM servers WHERE id = $1', [serverId]),
      ).toEqual([{ status: 'ready' }]);

      // Criterion 3: a following update keeps the applied files.
      const updated = (
        await request(ctx.http)
          .post(team(`/instances/${id}/updates`))
          .set('Cookie', owner)
          .send({})
          .expect(202)
      ).body as { update: { runId: string } };
      await succeeded(updated.update.runId, 10);
      conf = await odooConf(id);
      expect(conf).toContain(
        '; Two workers, so websockets go to the gevent port\n',
      );
      expect(conf).toMatch(/^workers = 2$/m);
      expect(conf).not.toContain('x_probe');
      expect(conf).not.toContain('smtp.example.test');
      expect(await extras(id)).toBe('# For the reports\n');
      expect(await tabulate(id)).toBeNull();
      expect((await viaNginx(hostname)).status).toBe(200);

      // Switched to production, its update sends real mail: smtp_* applies.
      const switched = (
        await request(ctx.http)
          .patch(team(`/instances/${id}`))
          .set('Cookie', owner)
          .send({ production: true })
          .expect(200)
      ).body as { update: { runId: string } };
      await succeeded(switched.update.runId, 10);
      expect(await odooConf(id)).toMatch(
        /^smtp_server = smtp\.example\.test$/m,
      );
      expect((await viaNginx(hostname)).status).toBe(200);

      // Clean up: the instance leaves nothing behind, its versions included.
      const removal = (
        await request(ctx.http)
          .delete(team(`/instances/${id}`))
          .set('Cookie', owner)
          .send({ confirmName: 'conf' })
          .expect(202)
      ).body.runId as string;
      await succeeded(removal, 5);
      expect(
        await db.query(
          'SELECT 1 FROM settings_versions WHERE instance_id = $1',
          [id],
        ),
      ).toEqual([]);
    },
    60 * MINUTE,
  );
});
