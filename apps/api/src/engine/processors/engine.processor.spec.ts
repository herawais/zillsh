import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import { createTestApp, resetDatabase } from '../../../test/app.js';
import {
  BACKUP_EXPORT,
  BACKUP_FOLDER,
  CLUSTER_CHECK,
  INSTANCE_BACKUP,
  INSTANCE_CONFIGURE,
  INSTANCE_DOMAINS,
  INSTANCE_REMOVE,
  INSTANCE_RESTART,
  INSTANCE_RESTORE,
  INSTANCE_START,
  INSTANCE_STOP,
  INSTANCE_UPDATE,
  METRICS_PRUNE,
  NOTIFICATION_DELIVER,
  SERVER_BOOTSTRAP,
  SERVER_CREATE,
} from '../jobs.js';
import { EngineProcessor } from './engine.processor.js';
import { InstanceRemove } from './instance-jobs.js';
import { PlaybookRuns } from './playbook-runs.js';

// The queue's one processor against the test database: a run's job is the one
// Zillsh's records name for it, whatever the queue holds.
describe('EngineProcessor', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let serverId: string;
  let storageId: string;
  const sql = (query: string, params: unknown[] = []) =>
    ctx.dataSource.query(query, params) as Promise<Record<string, unknown>[]>;
  const id = async (query: string, params: unknown[]) =>
    (await sql(query, params))[0].id as string;

  /** What was carried out: the processor's method, and the payload it got. */
  let calls: [string, Record<string, unknown>][] = [];
  const stub = (name: string) =>
    new Proxy(
      {},
      {
        get: (_, method: string) => (data: Record<string, unknown>) => {
          calls.push([`${name}.${method}`, data]);
          return Promise.resolve();
        },
      },
    ) as never;
  const processor = () =>
    new EngineProcessor(
      ctx.dataSource,
      stub('serverBootstrap'),
      stub('instanceUpdate'),
      stub('instanceRemove'),
      stub('instanceConfigure'),
      stub('instanceDomains'),
      stub('metrics'),
      stub('delivery'),
      stub('instanceBackup'),
      stub('instanceRestore'),
      stub('backupSchedule'),
      stub('activity'),
      stub('stopStart'),
      stub('sizes'),
      stub('backupFolder'),
      stub('serverCreate'),
      stub('backupExport'),
      stub('clusterCheck'),
      { recovering: new Set() } as never,
    );
  const carryOut = async (name: string, data: Record<string, unknown>) => {
    calls = [];
    await processor().process({
      id: 'job',
      name,
      data,
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job);
    return calls;
  };

  const run = (playbook: string, status = 'queued') =>
    id(
      `INSERT INTO runs (server_id, playbook, status) VALUES ($1, $2, $3) RETURNING id`,
      [serverId, playbook, status],
    );
  let port = 8100;
  const instance = async (name: string) => {
    await sql(
      `INSERT INTO instances (id, team_id, name, server_id, odoo_version, hostname,
                              status, http_port, gevent_port)
       SELECT $1, team_id, $1, id, '17.0', $4, 'running', $2, $2 + 1
       FROM servers WHERE id = $3`,
      [name, (port += 2), serverId, `${name}.zill.test`],
    );
    return name;
  };
  const named = (
    column: 'restart_run_id' | 'domains_run_id' | 'removal_run_id',
    instanceId: string,
    runId: string,
  ) =>
    sql(`UPDATE instances SET ${column} = $2 WHERE id = $1`, [
      instanceId,
      runId,
    ]);
  const update = (
    instanceId: string,
    runId: string,
    database = 'keep',
    from: { copy?: string; backup?: string } = {},
  ) =>
    id(
      `INSERT INTO updates (instance_id, run_id, trigger, upgrade, database, copy_from_id, backup_id)
       VALUES ($1, $2, 'manual', '"none"', $3, $4, $5) RETURNING id`,
      [instanceId, runId, database, from.copy ?? null, from.backup ?? null],
    );
  const backup = (
    instanceId: string,
    column: 'run_id' | 'export_run_id' | null = null,
    runId: string | null = null,
  ) =>
    id(
      `INSERT INTO backups (team_id, instance_id, source_instance_id, source_name, source_hostname,
                            storage_id, kind, key, odoo_version, status${column ? `, ${column}` : ''})
       SELECT team_id, $2, $2, $2, 'a.example.test', $3, 'manual', $4, '17.0', 'queued'${column ? ', $5::uuid' : ''}
       FROM servers WHERE id = $1 RETURNING id`,
      [
        serverId,
        instanceId,
        storageId,
        `key-${randomUUID()}`,
        ...(column ? [runId] : []),
      ],
    );
  const restore = (instanceId: string, backupId: string, runId: string) =>
    sql(
      `INSERT INTO restores (instance_id, backup_id, run_id) VALUES ($1, $2, $3)`,
      [instanceId, backupId, runId],
    );
  const state = async (runId: string) =>
    (await sql('SELECT status, log FROM runs WHERE id = $1', [runId]))[0];

  /** A job of another kind, naming other things: what a run's own job is not. */
  const other = (runId: string, name: string) =>
    [
      name === SERVER_BOOTSTRAP ? INSTANCE_REMOVE : SERVER_BOOTSTRAP,
      {
        runId,
        serverId: randomUUID(),
        instanceId: 'zzzz9999',
        updateId: randomUUID(),
        versionId: randomUUID(),
        backupId: randomUUID(),
        storageId: randomUUID(),
        state: 'absent',
      },
    ] as const;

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
    storageId = await id(
      `INSERT INTO backup_storages (team_id, name, kind, status, is_default, bucket, prefix, endpoint, region, access_key, secret_key)
       VALUES ($1, 'S', 's3', 'ready', true, 'b', '', 'http://s3', 'r', 'k', 'v1.x') RETURNING id`,
      [teamId],
    );
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  it('carries out each kind of run as the job its records name, with their ids', async () => {
    const a = await instance('aaaa1111');
    const kinds: [
      playbook: string,
      name: string,
      call: string,
      records: (runId: string) => Promise<Record<string, unknown>>,
    ][] = [
      [
        'server_bootstrap',
        SERVER_BOOTSTRAP,
        'serverBootstrap.run',
        () => Promise.resolve({ serverId }),
      ],
      [
        'server_create',
        SERVER_CREATE,
        'serverCreate.run',
        () => Promise.resolve({ serverId }),
      ],
      [
        'cluster_check',
        CLUSTER_CHECK,
        'clusterCheck.run',
        () => Promise.resolve({ serverId }),
      ],
      [
        'instance_deploy',
        INSTANCE_UPDATE,
        'instanceUpdate.run',
        async (runId) => ({ updateId: await update(a, runId) }),
      ],
      // An update that creates, copies or starts from a backup is its record
      // too: the instance, the source and the backup are the ones it names.
      [
        'instance_deploy',
        INSTANCE_UPDATE,
        'instanceUpdate.run',
        async (runId) => ({ updateId: await update(a, runId, 'create') }),
      ],
      [
        'instance_deploy',
        INSTANCE_UPDATE,
        'instanceUpdate.run',
        async (runId) => ({
          updateId: await update(a, runId, 'copy', {
            copy: await instance('eeee5555'),
          }),
        }),
      ],
      [
        'instance_deploy',
        INSTANCE_UPDATE,
        'instanceUpdate.run',
        async (runId) => ({
          updateId: await update(a, runId, 'restore', {
            backup: await backup(a),
          }),
        }),
      ],
      [
        'instance_configure',
        INSTANCE_CONFIGURE,
        'instanceConfigure.run',
        async (runId) => ({
          versionId: await id(
            `INSERT INTO settings_versions (instance_id, kind, text, status, run_id)
             VALUES ($1, 'odoo_conf', '', 'pending', $2) RETURNING id`,
            [a, runId],
          ),
        }),
      ],
      [
        'instance_configure',
        INSTANCE_RESTART,
        'instanceConfigure.restart',
        async (runId) => {
          await named('restart_run_id', a, runId);
          return { instanceId: a };
        },
      ],
      [
        'instance_stop',
        INSTANCE_STOP,
        'stopStart.stop',
        async (runId) => {
          await named('restart_run_id', a, runId);
          return { instanceId: a };
        },
      ],
      [
        'instance_start',
        INSTANCE_START,
        'stopStart.start',
        async (runId) => {
          await named('restart_run_id', a, runId);
          return { instanceId: a };
        },
      ],
      [
        'instance_domains',
        INSTANCE_DOMAINS,
        'instanceDomains.run',
        async (runId) => {
          await named('domains_run_id', a, runId);
          return { instanceId: a };
        },
      ],
      [
        'instance_remove',
        INSTANCE_REMOVE,
        'instanceRemove.run',
        async (runId) => {
          await named('removal_run_id', a, runId);
          return { instanceId: a };
        },
      ],
      [
        'instance_backup',
        INSTANCE_BACKUP,
        'instanceBackup.run',
        async (runId) => ({ backupId: await backup(a, 'run_id', runId) }),
      ],
      [
        'instance_restore',
        INSTANCE_RESTORE,
        'instanceRestore.run',
        async (runId) => {
          const backupId = await backup(a);
          await restore(a, backupId, runId);
          return { instanceId: a, backupId };
        },
      ],
      [
        'backup_export',
        BACKUP_EXPORT,
        'backupExport.run',
        async (runId) => ({
          backupId: await backup(a, 'export_run_id', runId),
        }),
      ],
      [
        'backup_folder',
        BACKUP_FOLDER,
        'backupFolder.run',
        async (runId) => {
          await sql(
            `UPDATE backup_storages SET run_id = $2, status = 'setting_up' WHERE id = $1`,
            [storageId, runId],
          );
          return { storageId, state: 'present' };
        },
      ],
    ];
    for (const [playbook, name, call, records] of kinds) {
      const runId = await run(playbook);
      const data = { runId, ...(await records(runId)) };
      // Its own job, with what else it carries.
      expect(await carryOut(name, { ...data, renew: ['d1'] }), name).toEqual([
        [call, { ...data, renew: ['d1'] }],
      ]);
      // A job of another kind that names the run, and other things.
      expect(await carryOut(...other(runId, name)), `${name}, forged`).toEqual([
        [call, expect.objectContaining(data)],
      ]);
    }
  });

  it('says absent for the run that removes a server folder', async () => {
    const runId = await run('backup_folder');
    await sql(
      `UPDATE backup_storages SET run_id = $2, status = 'removing' WHERE id = $1`,
      [storageId, runId],
    );
    expect(
      await carryOut(BACKUP_FOLDER, {
        runId,
        storageId,
        state: 'present',
        deleteBackups: true,
      }),
    ).toEqual([
      [
        'backupFolder.run',
        { runId, storageId, state: 'absent', deleteBackups: true },
      ],
    ]);
  });

  it('fails a queued run that nothing names any more, and carries out nothing', async () => {
    const b = await instance('bbbb2222');
    const exported = await run('backup_export');
    const deleted = await backup(b, 'export_run_id', exported);
    await sql('DELETE FROM backups WHERE id = $1', [deleted]);
    // A restore whose backup was deleted names no backup: the job's is not taken.
    const restored = await run('instance_restore');
    const gone = await backup(b);
    await restore(b, gone, restored);
    await sql('DELETE FROM backups WHERE id = $1', [gone]);
    const unknown = await run('instance_teleport');

    for (const runId of [exported, restored, unknown]) {
      expect(
        await carryOut(INSTANCE_RESTORE, {
          runId,
          instanceId: b,
          backupId: await backup(b),
        }),
      ).toEqual([]);
      const { status, log } = await state(runId);
      expect(status).toBe('failed');
      expect(log).toBe(
        'Zillsh: this run did not start: what it was queued for is gone.\n',
      );
    }
  });

  it('leaves alone a run that is no longer queued', async () => {
    const runId = await run('instance_deploy', 'success');
    expect(
      await carryOut(INSTANCE_UPDATE, { runId, updateId: randomUUID() }),
    ).toEqual([]);
    expect(await state(runId)).toEqual({ status: 'success', log: '' });
  });

  it("takes only a backup of the removal's own instance as its final backup", async () => {
    const c = await instance('cccc3333');
    const d = await instance('dddd4444');
    const runId = await run('instance_remove');
    await named('removal_run_id', c, runId);
    await sql(`UPDATE instances SET status = 'removing' WHERE id = $1`, [c]);
    const others = await backup(d, 'run_id', await run('instance_backup'));
    calls = [];
    await new InstanceRemove(
      ctx.dataSource,
      new PlaybookRuns(ctx.dataSource, stub('runner'), stub('secrets'), {
        recovering: new Set(),
      } as never),
      stub('alerts'),
      stub('activity'),
      stub('instanceBackup'),
    ).run({
      instanceId: c,
      runId,
      finalBackupId: others,
      statusBefore: 'stopped',
    });
    // The other instance's backup is not run, and the removal stops.
    expect(calls.map(([call]) => call)).not.toContain('instanceBackup.run');
    expect(calls.map(([call]) => call)).not.toContain('runner.run');
    expect((await state(runId)).status).toBe('failed');
    expect(
      await sql(
        `SELECT i.status AS instance, b.status AS backup
         FROM instances i, backups b WHERE i.id = $1 AND b.id = $2`,
        [c, others],
      ),
    ).toEqual([{ instance: 'stopped', backup: 'queued' }]);
  });

  it("skips a job of a run's kind that names no run", async () => {
    expect(await carryOut(INSTANCE_UPDATE, { updateId: randomUUID() })).toEqual(
      [],
    );
    expect(await carryOut(INSTANCE_REMOVE, { instanceId: 'aaaa1111' })).toEqual(
      [],
    );
  });

  it('carries out jobs without a run as the queue names them', async () => {
    expect(await carryOut(METRICS_PRUNE, {})).toEqual([
      ['metrics.prune', undefined],
      ['activity.prune', undefined],
    ]);
    const data = { notificationId: 'n', destinationId: 'd' };
    expect(await carryOut(NOTIFICATION_DELIVER, data)).toEqual([
      ['delivery.deliver', data],
    ]);
  });
});
