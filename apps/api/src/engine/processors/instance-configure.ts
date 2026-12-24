import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import { domainsVars } from '../../modules/instances/domain-rules.js';
import {
  domainsOf,
  recordCertificates,
} from '../../modules/instances/domains-store.js';
import {
  type Domain,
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
import { LoginKeys } from '../../modules/login-links/login-keys.js';
import { loginReadyAfter } from '../../modules/login-links/rules.js';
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
 * restarts an instance with its files as they are (instance.restart). Both
 * pass Zillsh's login key and store whether odoo.conf got the login lines
 * (M22); a failed run leaves that as it was, with the previous odoo.conf.
 */
@Injectable()
export class InstanceConfigure {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly secrets: SecretBox,
    private readonly activity: ActivityService,
    private readonly loginKeys: LoginKeys,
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
    // instance_configure would start it (T-089).
    if (instance.status === 'stopped')
      return skip(
        'the instance is stopped, so this change did not run. Start it first.',
      );

    const versions = {
      [version.kind]: version,
      [OTHER[version.kind]]: await appliedVersion(
        db,
        instance.id,
        OTHER[version.kind],
      ),
    } as Record<SettingsKind, SettingsVersion | null>;
    const domains = await domainsOf(db, instance.id);
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_configure',
      () => this.vars(instance, team, versions, domains),
    );
    await this.runs.finish(runId, outcome);
    if (outcome.ok) {
      await this.certificates(instance, outcome.result?.domains);
      const managed = outcome.result?.odoo_conf_managed;
      await this.end(
        instance,
        version,
        typeof managed === 'string' ? managed : null,
        null,
        claimed,
        loginReadyAfter(outcome),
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
    if (instance.status === 'stopped')
      return skip('the instance is stopped, so it was not restarted.');

    const versions: Record<SettingsKind, SettingsVersion | null> = {
      odoo_conf: await appliedVersion(db, instance.id, 'odoo_conf'),
      requirements: await appliedVersion(db, instance.id, 'requirements'),
    };
    const domains = await domainsOf(db, instance.id);
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_configure',
      () => this.vars(instance, team, versions, domains),
    );
    await this.runs.finish(runId, outcome);
    if (outcome.ok) await this.certificates(instance, outcome.result?.domains);
    const managed = outcome.ok ? outcome.result?.odoo_conf_managed : null;
    await this.restarted(
      instance,
      typeof managed === 'string' ? managed : null,
      outcome.ok,
      claimed,
      loginReadyAfter(outcome),
    );
  }

  /**
   * The certificates a configure reports: only issued ones count, as it asks
   * for none (T-083). Its site serves each domain that has one over HTTPS.
   */
  private async certificates(instance: Instance, reported: unknown) {
    await recordCertificates(this.dataSource.manager, instance.id, reported, {
      issuedOnly: true,
    });
    await this.activity.changed(instance.teamId, {
      kind: 'domains',
      id: instance.id,
    });
  }

  /** instance_configure's variables: the instance, its domains, the two files' texts and the login key. */
  private async vars(
    instance: Instance,
    team: Team,
    versions: Record<SettingsKind, SettingsVersion | null>,
    domains: Domain[],
  ) {
    const mailCatcher = !instance.production;
    return {
      zill_instance_id: instance.id,
      zill_odoo_version: instance.odooVersion,
      zill_http_port: instance.httpPort,
      zill_gevent_port: instance.geventPort,
      // Every domain: without zill_domains its site would serve the main one alone.
      ...domainsVars(instance.hostname, domains),
      zill_tls: team.tls,
      // Production sends real mail; every other instance's is caught.
      zill_mail_catcher: mailCatcher,
      ...runTexts(versions, this.secrets, mailCatcher),
      // Without it the run takes the login lines away (M22).
      zill_login_public_key: await this.loginKeys.publicKey(),
    };
  }

  /** Zillsh's lines of odoo.conf and login_ready as a run reported them; null leaves either as it is. */
  private async recordConf(
    db: Pick<EntityManager, 'query'>,
    instanceId: string,
    managedConf: string | null,
    loginReady: boolean | null,
  ) {
    if (managedConf === null && loginReady === null) return;
    await db.query(
      `UPDATE instances SET managed_conf = coalesce($2, managed_conf),
         login_ready = coalesce($3, login_ready) WHERE id = $1`,
      [instanceId, managedConf, loginReady],
    );
  }

  /** After a restart's run: what it reported of odoo.conf, then open pages and the team hear. */
  private async restarted(
    instance: Instance,
    managedConf: string | null,
    ok: boolean,
    { actorId }: { actorId: string | null },
    loginReady: boolean | null = null,
  ) {
    await this.recordConf(
      this.dataSource,
      instance.id,
      managedConf,
      loginReady,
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
    loginReady: boolean | null = null,
  ) {
    const ok = error === null;
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE settings_versions SET status = $2, error = $3
         WHERE id = $1 AND status = 'pending'`,
        [version.id, ok ? 'applied' : 'failed', error],
      );
      await this.recordConf(manager, instance.id, managedConf, loginReady);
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
