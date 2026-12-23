import { createTestApp, resetDatabase } from '../../../test/app.js';
import { StaleRuns } from './stale-runs.js';

// The startup sweep against the test database: what a restart leaves behind.
describe('StaleRuns', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let serverId: string;
  const sql = (query: string, params: unknown[] = []) =>
    ctx.dataSource.query(query, params) as Promise<Record<string, unknown>[]>;
  const id = async (query: string, params: unknown[]) =>
    (await sql(query, params))[0].id as string;

  const run = (playbook: string, status: string) =>
    id(
      `INSERT INTO runs (server_id, playbook, status) VALUES ($1, $2, $3) RETURNING id`,
      [serverId, playbook, status],
    );
  let port = 8100;
  const instance = async (
    name: string,
    status: string,
    removalRunId: string | null = null,
  ) => {
    await sql(
      `INSERT INTO instances (id, team_id, name, server_id, odoo_version, hostname,
                              status, http_port, gevent_port, removal_run_id)
       SELECT $1, team_id, $1, id, '17.0', $6, $2, $3, $3 + 1, $4
       FROM servers WHERE id = $5`,
      [name, status, (port += 2), removalRunId, serverId, `${name}.zill.test`],
    );
    return name;
  };
  /** An update creating the database, its admin password still stored. */
  const creation = async (instanceId: string, runId: string) =>
    id(
      `INSERT INTO updates (instance_id, run_id, trigger, upgrade, database, admin_password)
       VALUES ($1, $2, 'create', '"none"', 'create', 'v1.stored') RETURNING id`,
      [instanceId, runId],
    );
  const status = async (table: 'instances' | 'runs', rowId: string) =>
    (await sql(`SELECT status FROM ${table} WHERE id = $1`, [rowId]))[0].status;
  const password = async (updateId: string) =>
    (
      await sql('SELECT admin_password FROM updates WHERE id = $1', [updateId])
    )[0].admin_password;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
    const teamId = await id(
      `INSERT INTO teams (name) VALUES ('Ops') RETURNING id`,
      [],
    );
    serverId = await id(
      `INSERT INTO servers (team_id, name, host, ssh_user, private_key, public_key, status)
       VALUES ($1, 'Box', 'h.example.test', 'ubuntu', 'encrypted', 'ssh-ed25519 AAAA', 'ready') RETURNING id`,
      [teamId],
    );
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  it('sets an instance whose removal a restart cut off back to failed, so it can be removed again', async () => {
    const cutOff = await run('instance_remove', 'running');
    const waiting = await run('instance_remove', 'queued');
    const gone = await instance('gone', 'removing', cutOff);
    const next = await instance('next', 'removing', waiting);

    await new StaleRuns(ctx.dataSource).sweep();

    expect(await status('runs', cutOff)).toBe('failed');
    expect(await status('instances', gone)).toBe('failed');
    // A queued removal's job survives in Redis and still runs.
    expect(await status('runs', waiting)).toBe('queued');
    expect(await status('instances', next)).toBe('removing');
  });

  it('takes login links away from an instance whose update or removal a restart cut off', async () => {
    const ready = async (instanceId: string) =>
      (
        await sql('SELECT login_ready FROM instances WHERE id = $1', [
          instanceId,
        ])
      )[0].login_ready as boolean;
    const removal = await run('instance_remove', 'running');
    const removed = await instance('cutrem', 'removing', removal);
    const updated = await instance('cutupd', 'updating');
    const update = await run('instance_deploy', 'running');
    await sql(
      `INSERT INTO updates (instance_id, run_id, trigger, upgrade, database)
       VALUES ($1, $2, 'manual', '"none"', 'keep')`,
      [updated, update],
    );
    // A restart cut off: the playbook put nothing back, but it never takes the lines away.
    const kept = await instance('cutrst', 'running');
    await sql(`UPDATE instances SET restart_run_id = $2 WHERE id = $1`, [
      kept,
      await run('instance_configure', 'running'),
    ]);
    await sql(`UPDATE instances SET login_ready = true WHERE id = ANY($1)`, [
      [removed, updated, kept],
    ]);

    await new StaleRuns(ctx.dataSource).sweep();

    expect(await ready(removed)).toBe(false);
    expect(await ready(updated)).toBe(false);
    expect(await ready(kept)).toBe(true);
  });

  it('fails a server only when its bootstrap was cut off, so its metrics keep being read', async () => {
    const serverStatus = async () =>
      (await sql('SELECT status FROM servers WHERE id = $1', [serverId]))[0]
        .status;
    await sql(`UPDATE servers SET status = 'ready' WHERE id = $1`, [serverId]);
    for (const playbook of [
      'instance_deploy',
      'instance_configure',
      'instance_backup',
      'instance_restore',
      'instance_remove',
    ])
      await run(playbook, 'running');

    await new StaleRuns(ctx.dataSource).sweep();
    expect(await serverStatus()).toBe('ready');

    for (const playbook of ['server_bootstrap', 'cluster_check']) {
      await sql(`UPDATE servers SET status = 'ready' WHERE id = $1`, [
        serverId,
      ]);
      const own = await run(playbook, 'running');
      await new StaleRuns(ctx.dataSource).sweep();
      expect(await status('runs', own)).toBe('failed');
      expect(await serverStatus()).toBe('failed');
    }
  });

  it('clears the admin password of every creation whose run ended, and only theirs', async () => {
    const cutOff = await run('instance_deploy', 'running');
    const endedEarlier = await run('instance_deploy', 'failed');
    const waiting = await run('instance_deploy', 'queued');
    const interrupted = await creation(
      await instance('fresh', 'creating'),
      cutOff,
    );
    const leftOver = await creation(
      await instance('old', 'failed'),
      endedEarlier,
    );
    const queued = await creation(await instance('later', 'creating'), waiting);

    await new StaleRuns(ctx.dataSource).sweep();

    expect(await status('instances', 'fresh')).toBe('failed');
    expect(await password(interrupted)).toBeNull();
    expect(await password(leftOver)).toBeNull();
    // Its run has yet to start: it needs the password.
    expect(await password(queued)).toBe('v1.stored');
    expect(await status('instances', 'later')).toBe('creating');
  });

  it('ends a backup with its run, and with its sizes only when that succeeded', async () => {
    const storageId = await id(
      `INSERT INTO backup_storages (team_id, name, kind, status, is_default, bucket, prefix, endpoint, region, access_key, secret_key)
       SELECT team_id, 'S', 's3', 'ready', true, 'b', '', 'http://s3', 'r', 'k', 'v1.x' FROM servers WHERE id = $1 RETURNING id`,
      [serverId],
    );
    const backup = (runId: string) =>
      id(
        `INSERT INTO backups (team_id, source_instance_id, source_name, source_hostname, storage_id, kind, key, odoo_version, status, run_id)
         SELECT team_id, 'gone1234', 'gone', 'gone.example.test', $2, 'manual', 'key-' || $3::text, '17.0', 'running', $3::uuid FROM servers WHERE id = $1 RETURNING id`,
        [serverId, storageId, runId],
      );
    const done = await run('instance_backup', 'success');
    await sql(
      `UPDATE runs SET result = '{"database_bytes": 12, "filestore_bytes": null}' WHERE id = $1`,
      [done],
    );
    const cutOff = await backup(await run('instance_backup', 'running'));
    const succeeded = await backup(done);
    const waiting = await backup(await run('instance_backup', 'queued'));

    await new StaleRuns(ctx.dataSource).sweep();

    const row = async (backupId: string) =>
      (
        await sql(
          'SELECT status, database_bytes, filestore_bytes FROM backups WHERE id = $1',
          [backupId],
        )
      )[0];
    const none = { database_bytes: null, filestore_bytes: null };
    expect(await row(cutOff)).toEqual({ status: 'failed', ...none });
    expect(await row(succeeded)).toEqual({
      status: 'success',
      ...none,
      database_bytes: '12',
    });
    expect(await row(waiting)).toEqual({ status: 'running', ...none });
  });

  it('sets an instance whose restore was cut off to failed on a server, and running in the cluster, where its data are whole', async () => {
    const restored = async (instanceId: string, now: string) => {
      const owner = await instance(instanceId, now);
      await sql(`INSERT INTO restores (instance_id, run_id) VALUES ($1, $2)`, [
        owner,
        await run('instance_restore', 'running'),
      ]);
      return owner;
    };
    const onServer = await restored('rstsrv', 'updating');
    await new StaleRuns(ctx.dataSource).sweep();
    expect(await status('instances', onServer)).toBe('failed');

    await sql(`UPDATE servers SET kind = 'cluster' WHERE id = $1`, [serverId]);
    const inCluster = await restored('rstclu', 'updating');
    const stopped = await restored('rstoff', 'stopped');
    await new StaleRuns(ctx.dataSource).sweep();
    await sql(`UPDATE servers SET kind = 'ssh' WHERE id = $1`, [serverId]);
    expect(await status('instances', inCluster)).toBe('running');
    expect(await status('instances', stopped)).toBe('stopped');
  });

  it("ends every pending settings version whose run ended with its run's outcome", async () => {
    const owner = await instance('conf', 'running');
    const version = (runId: string) =>
      id(
        `INSERT INTO settings_versions (instance_id, kind, text, status, run_id)
         VALUES ($1, 'requirements', 'tabulate', 'pending', $2) RETURNING id`,
        [owner, runId],
      );
    const cutOff = await version(await run('instance_configure', 'running'));
    const succeeded = await version(await run('instance_configure', 'success'));
    const waiting = await version(await run('instance_configure', 'queued'));

    await new StaleRuns(ctx.dataSource).sweep();

    const row = async (versionId: string) =>
      (
        await sql('SELECT status, error FROM settings_versions WHERE id = $1', [
          versionId,
        ])
      )[0];
    expect(await row(cutOff)).toEqual({
      status: 'failed',
      error: 'Interrupted: Zillsh restarted during this run',
    });
    // Its run applied it before the process died: the server has it.
    expect(await row(succeeded)).toEqual({ status: 'applied', error: null });
    expect(await row(waiting)).toEqual({ status: 'pending', error: null });
  });
});
