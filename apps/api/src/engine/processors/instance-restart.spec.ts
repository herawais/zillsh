import type { DataSource } from 'typeorm';
import type { ActivityService } from '../../modules/activity/activity.service.js';
import { Instance } from '../../modules/instances/entities.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import { Team } from '../../modules/teams/entities.js';
import { InstanceConfigure } from './instance-configure.js';
import type { PlaybookOutcome, PlaybookRuns } from './playbook-runs.js';

// instance.restart without a server: the playbook run is a stub, so this checks
// what the job passes to instance_configure and what it records.
describe('InstanceConfigure.restart', () => {
  const box = new SecretBox(Buffer.alloc(32, 7));
  let instance: Record<string, unknown>;
  let outcome: PlaybookOutcome;
  let vars: Record<string, unknown> | undefined;
  let query: ReturnType<typeof vi.fn>;
  let runs: Record<string, ReturnType<typeof vi.fn>>;
  let activity: Record<string, ReturnType<typeof vi.fn>>;
  let job: InstanceConfigure;

  beforeEach(() => {
    instance = {
      id: 'shop0001',
      teamId: 'team-1',
      name: 'shop',
      serverId: 'server-1',
      status: 'running',
      production: false,
      odooVersion: '17.0',
      httpPort: 8100,
      geventPort: 8101,
      hostname: 'shop.zill.test',
      restartRunId: 'run-1',
    };
    outcome = {
      ok: true,
      unreachable: false,
      result: { odoo_conf_managed: 'db_name = shop0001' },
    };
    vars = undefined;
    const applied: Record<string, { kind: string; text: string }> = {
      odoo_conf: {
        kind: 'odoo_conf',
        text: box.encrypt('workers = 2\nsmtp_password = secret\n'),
      },
      requirements: { kind: 'requirements', text: 'tabulate==0.9.0\n' },
    };
    const manager = {
      findOneBy: vi.fn((entity: unknown, where: Record<string, unknown>) => {
        if (entity === Instance)
          return Promise.resolve(
            where.id === instance.id &&
              where.restartRunId === instance.restartRunId
              ? instance
              : null,
          );
        if (entity === Server) return Promise.resolve({ id: 'server-1' });
        if (entity === Team)
          return Promise.resolve({ id: 'team-1', tls: 'none' });
        return Promise.resolve(null);
      }),
      findOne: vi.fn((_entity: unknown, options: { where: { kind: string } }) =>
        Promise.resolve(applied[options.where.kind] ?? null),
      ),
    };
    query = vi.fn(() => Promise.resolve([]));
    runs = {
      claim: vi.fn(() => Promise.resolve({ actorId: 'user-1' })),
      execute: vi.fn(
        async (
          _runId: string,
          _server: unknown,
          playbook: string,
          prepare: () =>
            Promise<Record<string, unknown>> | Record<string, unknown>,
        ) => {
          expect(playbook).toBe('instance_configure');
          vars = await prepare();
          return outcome;
        },
      ),
      finish: vi.fn(() => Promise.resolve()),
    };
    activity = {
      changed: vi.fn(() => Promise.resolve()),
      record: vi.fn(() => Promise.resolve({})),
    };
    job = new InstanceConfigure(
      { manager, query } as unknown as DataSource,
      runs as unknown as PlaybookRuns,
      box,
      activity as unknown as ActivityService,
    );
  });

  it('runs instance_configure with both applied files, then records instance.restarted', async () => {
    await job.restart({ instanceId: 'shop0001', runId: 'run-1' });

    expect(vars).toEqual({
      zill_instance_id: 'shop0001',
      zill_odoo_version: '17.0',
      zill_http_port: 8100,
      zill_gevent_port: 8101,
      zill_hostname: 'shop.zill.test',
      zill_tls: 'none',
      zill_mail_catcher: true,
      // smtp_* stays out while mail is caught, as for any run.
      zill_odoo_conf: 'workers = 2\n',
      zill_requirements: 'tabulate==0.9.0\n',
    });
    expect(runs.finish).toHaveBeenCalledWith('run-1', outcome);
    expect(query).toHaveBeenCalledWith(
      'UPDATE instances SET managed_conf = $2 WHERE id = $1',
      ['shop0001', 'db_name = shop0001'],
    );
    expect(activity.changed).toHaveBeenCalledWith('team-1', {
      kind: 'instance',
      id: 'shop0001',
    });
    expect(activity.record).toHaveBeenCalledWith({
      teamId: 'team-1',
      kind: 'instance.restarted',
      message: 'Restart of shop succeeded',
      link: '/teams/team-1/instances/shop0001',
      instanceId: 'shop0001',
      serverId: 'server-1',
      actorId: 'user-1',
    });
  });

  it('records instance.restart_failed when the run fails, and keeps the managed lines', async () => {
    outcome = { ok: false, unreachable: false };
    await job.restart({ instanceId: 'shop0001', runId: 'run-1' });

    expect(query).not.toHaveBeenCalledWith(
      'UPDATE instances SET managed_conf = $2 WHERE id = $1',
      expect.anything(),
    );
    expect(activity.record).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'instance.restart_failed',
        message: 'Restart of shop failed',
        actorId: 'user-1',
      }),
    );
  });

  it('does not run on an instance being removed, and fails its run', async () => {
    instance.status = 'removing';
    await job.restart({ instanceId: 'shop0001', runId: 'run-1' });

    expect(runs.execute).not.toHaveBeenCalled();
    expect(runs.finish).toHaveBeenCalledWith('run-1', {
      ok: false,
      unreachable: false,
    });
    expect(query).toHaveBeenCalledWith(
      'UPDATE runs SET log = log || $2 WHERE id = $1',
      [
        'run-1',
        'Zillsh: the instance is being removed, so it was not restarted.\n',
      ],
    );
    expect(activity.record).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'instance.restart_failed' }),
    );
  });

  it('runs nothing for a run that is not the instance’s latest restart', async () => {
    await job.restart({ instanceId: 'shop0001', runId: 'run-0' });

    expect(runs.execute).not.toHaveBeenCalled();
    expect(runs.finish).toHaveBeenCalledWith('run-0', {
      ok: false,
      unreachable: false,
    });
    expect(activity.record).not.toHaveBeenCalled();
  });

  it('does nothing when the run was already claimed', async () => {
    runs.claim.mockResolvedValue(null);
    await job.restart({ instanceId: 'shop0001', runId: 'run-1' });

    expect(runs.execute).not.toHaveBeenCalled();
    expect(runs.finish).not.toHaveBeenCalled();
  });
});
