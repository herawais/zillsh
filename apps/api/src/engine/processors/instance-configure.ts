import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import {
  Instance,
  type SettingsKind,
  SettingsVersion,
} from '../../modules/instances/entities.js';
import { FILE_NAMES } from '../../modules/instances/settings-files.js';
import {
  appliedVersion,
  runTexts,
} from '../../modules/instances/settings-store.js';
import { instanceLink } from '../../modules/instances/views.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import { Team } from '../../modules/teams/entities.js';
import type { InstanceConfigureJob, InstanceRestartJob } from '../jobs.js';
import { PlaybookRuns } from './playbook-runs.js';
import { runError } from './run-error.js';

const OTHER: Record<SettingsKind, SettingsKind> = {
  odoo_conf: 'requirements',
  requirements: 'odoo_conf',
};

/**
 * instance.configure: applies a pending version of an instance's odoo.conf or
 * requirements.txt with instance_configure, the other file as applied. The
 * version becomes applied only if the run succeeds; a failed run leaves the
 * applied file current, as the playbook puts the server back to it. It also
 * restarts an instance with its files as they are (instance.restart).
 */
@Injectable()
export class InstanceConfigure {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly secrets: SecretBox,
    private readonly activity: ActivityService,
  ) {}

  async run({ versionId, runId }: InstanceConfigureJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const version = await db.findOneBy(SettingsVersion, {
      id: versionId,
      runId,
    });
    const instance =
      version && (await db.findOneBy(Instance, { id: version.instanceId }));
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    const team =
      instance && (await db.findOneBy(Team, { id: instance.teamId }));
    const skip = async (reason: string) => {
      await this.dataSource.query(
        'UPDATE runs SET log = log || $2 WHERE id = $1',
        [runId, `Zillsh: ${reason}\n`],
      );
      await this.runs.finish(runId, { ok: false, unreachable: false });
      if (instance && version)
        await this.end(instance, version, null, `Zillsh: ${reason}`, claimed);
    };
    if (!version || !instance || !server || !team)
      return skip(
        'the instance or its server is gone, so this change did not run.',
      );
    if (version.status !== 'pending') {
      await this.runs.finish(runId, { ok: false, unreachable: false });
      return;
    }
    if (instance.status === 'removing')
      return skip('the instance is being removed, so this change did not run.');

    const versions = {
      [version.kind]: version,
      [OTHER[version.kind]]: await appliedVersion(
        db,
        instance.id,
        OTHER[version.kind],
      ),
    } as Record<SettingsKind, SettingsVersion | null>;
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_configure',
      () => this.vars(instance, team, versions),
    );
    await this.runs.finish(runId, outcome);
    if (outcome.ok) {
      const managed = outcome.result?.odoo_conf_managed;
      await this.end(
        instance,
        version,
        typeof managed === 'string' ? managed : null,
        null,
        claimed,
      );
      return;
    }
    const [{ log }] = (await this.dataSource.query(
      'SELECT log FROM runs WHERE id = $1',
      [runId],
    )) as { log: string }[];
    await this.end(instance, version, null, runError(log), claimed);
  }

  /**
   * instance.restart (T-071): restarts the instance's Odoo with its current
   * settings, by running instance_configure with both files as applied. The
   * files don't change, so the run only restarts the unit. The instance's
   * status stays as it is, as during a settings change.
   */
  async restart({ instanceId, runId }: InstanceRestartJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const instance = await db.findOneBy(Instance, {
      id: instanceId,
      restartRunId: runId,
    });
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    const team =
      instance && (await db.findOneBy(Team, { id: instance.teamId }));
    const skip = async (reason: string) => {
      await this.dataSource.query(
        'UPDATE runs SET log = log || $2 WHERE id = $1',
        [runId, `Zillsh: ${reason}\n`],
      );
      await this.runs.finish(runId, { ok: false, unreachable: false });
      if (instance) await this.restarted(instance, null, false, claimed);
    };
    if (!instance || !server || !team)
      return skip(
        'the instance or its server is gone, so this restart did not run.',
      );
    if (instance.status === 'removing')
      return skip('the instance is being removed, so it was not restarted.');

    const versions: Record<SettingsKind, SettingsVersion | null> = {
      odoo_conf: await appliedVersion(db, instance.id, 'odoo_conf'),
      requirements: await appliedVersion(db, instance.id, 'requirements'),
    };
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_configure',
      () => this.vars(instance, team, versions),
    );
    await this.runs.finish(runId, outcome);
    const managed = outcome.ok ? outcome.result?.odoo_conf_managed : null;
    await this.restarted(
      instance,
      typeof managed === 'string' ? managed : null,
      outcome.ok,
      claimed,
    );
  }

  /** instance_configure's variables: the instance, and the two files' texts. */
  private vars(
    instance: Instance,
    team: Team,
    versions: Record<SettingsKind, SettingsVersion | null>,
  ) {
    const mailCatcher = !instance.production;
    return {
      zill_instance_id: instance.id,
      zill_odoo_version: instance.odooVersion,
      zill_http_port: instance.httpPort,
      zill_gevent_port: instance.geventPort,
      zill_hostname: instance.hostname,
      zill_tls: team.tls,
      // Production sends real mail; every other instance's is caught.
      zill_mail_catcher: mailCatcher,
      ...runTexts(versions, this.secrets, mailCatcher),
    };
  }

  /** After a restart's run: Zillsh's lines of odoo.conf as it reported them, then open pages and the team hear. */
  private async restarted(
    instance: Instance,
    managedConf: string | null,
    ok: boolean,
    { actorId }: { actorId: string | null },
  ) {
    if (managedConf !== null)
      await this.dataSource.query(
        'UPDATE instances SET managed_conf = $2 WHERE id = $1',
        [instance.id, managedConf],
      );
    const { teamId } = instance;
    await this.activity.changed(teamId, { kind: 'instance', id: instance.id });
    await this.activity.record({
      teamId,
      kind: ok ? 'instance.restarted' : 'instance.restart_failed',
      message: `Restart of ${instance.name} ${ok ? 'succeeded' : 'failed'}`,
      link: instanceLink(teamId, instance.id),
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId,
    });
  }

  /**
   * The version becomes applied (with Zillsh's lines of odoo.conf as the run
   * reported them) or failed with `error`; then open pages and the team hear.
   */
  private async end(
    instance: Instance,
    version: SettingsVersion,
    managedConf: string | null,
    error: string | null,
    { actorId }: { actorId: string | null },
  ) {
    const ok = error === null;
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE settings_versions SET status = $2, error = $3
         WHERE id = $1 AND status = 'pending'`,
        [version.id, ok ? 'applied' : 'failed', error],
      );
      if (managedConf !== null)
        await manager.query(
          'UPDATE instances SET managed_conf = $2 WHERE id = $1',
          [instance.id, managedConf],
        );
    });
    const { teamId } = instance;
    await this.activity.changed(teamId, {
      kind: 'settings',
      id: version.id,
      instanceId: instance.id,
    });
    await this.activity.changed(teamId, { kind: 'instance', id: instance.id });
    const file = FILE_NAMES[version.kind];
    await this.activity.record({
      teamId,
      kind: ok ? 'settings.applied' : 'settings.failed',
      message: `Change to ${file} of ${instance.name} ${ok ? 'applied' : 'failed'}`,
      link: `${instanceLink(teamId, instance.id)}/settings`,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId,
    });
  }
}
