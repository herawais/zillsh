import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import type { ActivityKind } from '../../modules/activity/kinds.js';
import {
  Branch,
  Build,
  Instance,
  Project,
} from '../../modules/projects/entities.js';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { isHttpsUrl } from '../../modules/projects/git.js';
import {
  catchesMail,
  optionsToApply,
} from '../../modules/projects/instance-settings.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import type {
  InstanceConfigureJob,
  InstanceDeployJob,
  InstanceRemoveJob,
} from '../jobs.js';
import { PlaybookRuns } from './playbook-runs.js';

const text = (value: unknown) => (typeof value === 'string' ? value : null);
/** The deploy's `requirements`: the repository's to choose, NUL included, which Postgres text refuses. */
const requirementsOf = (value: unknown) =>
  typeof value === 'string'
    ? value.replaceAll('\u0000', '').slice(0, 64 * 1024)
    : null;

/** What instance_deploy and instance_configure both take about the instance, with its current values. */
function instanceVars(instance: Instance, branch: Branch, project: Project) {
  return {
    zill_instance_id: instance.id,
    zill_odoo_version: project.odooVersion,
    zill_http_port: instance.httpPort,
    zill_gevent_port: instance.geventPort,
    zill_hostname: instance.hostname,
    zill_tls: project.team.tls,
    // Production sends real mail; every other stage's is caught (T-033).
    zill_mail_catcher: catchesMail(branch.stage),
  };
}

/** The settings variables. While the stage catches mail the playbooks refuse smtp_*, so those stay out. */
function settingsVars(
  odooOptions: Record<string, string>,
  pythonPackages: string[],
  stage: Branch['stage'],
) {
  return {
    zill_odoo_options: optionsToApply(odooOptions, catchesMail(stage)),
    zill_python_packages: pythonPackages,
  };
}

/** instance.deploy: runs a build as its branch's instance. */
@Injectable()
export class InstanceDeploy {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly secrets: SecretBox,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
  ) {}

  async run({ buildId, runId }: InstanceDeployJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const build = await db.findOne(Build, {
      where: { id: buildId },
      relations: { branch: true },
    });
    const branch = build?.branch;
    const instance =
      branch && (await db.findOneBy(Instance, { branchId: branch.id }));
    const project =
      branch &&
      (await db.findOne(Project, {
        where: { id: branch.projectId },
        relations: { team: true },
      }));
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    if (!build || !branch || !instance || !project || !server) {
      await this.runs.finish(runId, { ok: false, unreachable: false });
      return;
    }

    const { teamId } = project;
    const record = (
      outcome: 'started' | 'succeeded' | 'failed',
      relatedInstanceId?: string,
    ) =>
      this.activity.record({
        teamId,
        kind: `build.${outcome}`,
        message: `Build of ${branch.name} on ${project.name} ${outcome}`,
        link: `/teams/${teamId}/projects/${project.id}/builds/${build.id}`,
        projectId: project.id,
        branch: branch.name,
        instanceId: instance.id,
        relatedInstanceId,
        serverId: server.id,
        actorId: claimed.actorId,
      });
    const instanceChanged = () =>
      this.activity.changed(teamId, { kind: 'instance', id: instance.id });

    await db.update(Instance, instance.id, { status: 'deploying' });
    await instanceChanged();
    await record('started');
    let copiedFrom: string | undefined;
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_deploy',
      async (log) => {
        const database = await this.database(branch, instance, log);
        copiedFrom = database.zill_copy_from as string | undefined;
        return { ...this.vars(build, branch, instance, project), ...database };
      },
      {
        onStep: () =>
          void this.activity.changed(teamId, {
            kind: 'build',
            id: build.id,
            projectId: project.id,
          }),
      },
    );
    await this.runs.finish(runId, outcome);

    if (!outcome.ok) {
      await db.update(Instance, instance.id, { status: 'failed' });
      await instanceChanged();
      await this.alerts.runFailed(runId);
      await record('failed');
      return;
    }
    const commit = text(outcome.result?.commit);
    const message = text(outcome.result?.commit_message);
    const requirements = requirementsOf(outcome.result?.requirements);
    await db.update(Build, build.id, {
      ...(commit ? { commit } : {}),
      ...(message ? { commitMessage: message.slice(0, 500) } : {}),
    });
    await db.update(Instance, instance.id, {
      status: 'running',
      currentBuildId: build.id,
      ...(requirements !== null ? { requirements } : {}),
    });
    await instanceChanged();
    // A staging copy names production, so production's feed shows it.
    await record(
      'succeeded',
      outcome.result?.database === 'copied' ? copiedFrom : undefined,
    );
  }

  /** The instance_deploy variables, exactly as playbook-contract.md lists them. */
  private vars(
    build: Build,
    branch: Branch,
    instance: Instance,
    project: Project,
  ): Record<string, unknown> {
    return {
      ...instanceVars(instance, branch, project),
      zill_repo_url: project.gitUrl,
      zill_repo_branch: branch.name,
      zill_repo_commit: build.commit ?? '',
      // Public HTTPS repositories need no key.
      zill_deploy_key: isHttpsUrl(project.gitUrl)
        ? ''
        : this.secrets.decrypt(project.deployPrivateKey),
      zill_tls_email: project.team.tlsEmail ?? '',
      // Every deploy passes the applied settings: without them it writes a
      // plain odoo.conf and uninstalls the extra packages.
      ...settingsVars(
        instance.odooOptions,
        instance.pythonPackages,
        branch.stage,
      ),
    };
  }

  /**
   * What happens to the database, by the branch's stage now (T-026): development is
   * always fresh with demo data; production starts fresh without, then keeps its data;
   * staging is a neutralized copy of production, or fresh when it cannot be.
   */
  private async database(
    branch: Branch,
    instance: Instance,
    log: (line: string) => void,
  ): Promise<Record<string, unknown>> {
    if (branch.stage === 'development')
      return { zill_database: 'fresh', zill_demo: true };
    if (branch.stage === 'production')
      return {
        zill_database: instance.currentBuildId ? 'keep' : 'fresh',
        zill_demo: false,
      };
    const production = await this.dataSource.manager.findOne(Instance, {
      where: {
        branch: { projectId: branch.projectId, stage: 'production' },
      },
    });
    const why = !production
      ? 'the project has no production branch'
      : production.status !== 'running'
        ? `the production instance is ${production.status}`
        : production.serverId !== instance.serverId
          ? 'the production instance is on another server'
          : null;
    if (!production || why) {
      log(`Zillsh: building staging with a fresh database: ${why}.`);
      return { zill_database: 'fresh', zill_demo: false };
    }
    return {
      zill_database: 'copy',
      zill_copy_from: production.id,
      zill_demo: false,
    };
  }
}

/** instance.remove: removes an instance from its server, then forgets it and its branch. */
@Injectable()
export class InstanceRemove {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
  ) {}

  async run({ instanceId, runId }: InstanceRemoveJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const instance = await db.findOne(Instance, {
      where: { id: instanceId },
      relations: { branch: { project: true } },
    });
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    if (!instance || !server) {
      await this.runs.finish(runId, { ok: !instance, unreachable: false }); // already gone: nothing to do
      return;
    }

    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_remove',
      () => ({
        zill_instance_id: instance.id,
        zill_hostname: instance.hostname,
      }),
    );
    await this.runs.finish(runId, outcome);
    const { branch } = instance;
    const { project } = branch;
    const projectLink = `/teams/${project.teamId}/projects/${project.id}`;
    const record = (kind: ActivityKind, message: string, link: string) =>
      this.activity.record({
        teamId: project.teamId,
        kind,
        message,
        link,
        projectId: project.id,
        branch: branch.name,
        instanceId: instance.id,
        serverId: server.id,
        actorId: claimed.actorId,
      });
    if (!outcome.ok) {
      await db.update(Instance, instance.id, { status: 'failed' });
      await this.activity.changed(project.teamId, {
        kind: 'instance',
        id: instance.id,
      });
      await this.alerts.runFailed(runId);
      await record(
        'instance.removal_failed',
        `Removal of ${branch.name} on ${project.name} failed`,
        `${projectLink}/instances/${instance.id}`,
      );
      return;
    }
    // Deleting the branch deletes its instance and builds too (ON DELETE CASCADE).
    await db.delete(Branch, instance.branchId);
    await record(
      'instance.removed',
      `Instance of ${branch.name} on ${project.name} removed`,
      projectLink,
    );
  }
}

/**
 * instance.configure: applies an instance's pending settings. They become its
 * applied settings only if the run succeeds; a failed run leaves the applied
 * ones as they were, as the playbook rolls the server back to them.
 */
@Injectable()
export class InstanceConfigure {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly activity: ActivityService,
  ) {}

  async run({ instanceId, runId }: InstanceConfigureJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const instance = await db.findOne(Instance, {
      where: { id: instanceId },
      relations: { branch: { project: { team: true } } },
    });
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    const pending =
      instance?.settingsRunId === runId ? instance.pendingSettings : null;
    if (!instance || !server || !pending) {
      await this.runs.finish(runId, { ok: false, unreachable: false });
      if (instance && pending)
        await this.end(instance, runId, false, claimed.actorId);
      return;
    }

    const { branch } = instance;
    const { project } = branch;
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_configure',
      () => ({
        ...instanceVars(instance, branch, project),
        ...settingsVars(
          pending.odooOptions,
          pending.pythonPackages,
          branch.stage,
        ),
      }),
    );
    await this.runs.finish(runId, outcome);
    await this.end(instance, runId, outcome.ok, claimed.actorId);
  }

  /** Pending becomes applied on success, and is dropped on failure; then the team hears of it. */
  private async end(
    instance: Instance,
    runId: string,
    ok: boolean,
    actorId: string | null,
  ) {
    // Only while this run is still the instance's settings run.
    await this.dataSource.query(
      ok
        ? `UPDATE instances SET odoo_options = pending_settings->'odooOptions',
             python_packages = pending_settings->'pythonPackages', pending_settings = NULL
           WHERE id = $1 AND settings_run_id = $2 AND pending_settings IS NOT NULL`
        : `UPDATE instances SET pending_settings = NULL WHERE id = $1 AND settings_run_id = $2`,
      [instance.id, runId],
    );
    const { branch } = instance;
    const { project } = branch;
    await this.activity.changed(project.teamId, {
      kind: 'instance',
      id: instance.id,
    });
    await this.activity.record({
      teamId: project.teamId,
      kind: ok ? 'settings.applied' : 'settings.failed',
      message: ok
        ? `Settings applied to ${branch.name} on ${project.name}`
        : `Settings change for ${branch.name} on ${project.name} failed`,
      link: `/teams/${project.teamId}/projects/${project.id}/instances/${instance.id}/settings`,
      projectId: project.id,
      branch: branch.name,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId,
    });
  }
}
