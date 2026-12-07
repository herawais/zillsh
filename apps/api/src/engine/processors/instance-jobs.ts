import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  Branch,
  Build,
  Instance,
  Project,
} from '../../modules/projects/entities.js';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { isHttpsUrl } from '../../modules/projects/git.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import type { InstanceDeployJob, InstanceRemoveJob } from '../jobs.js';
import { PlaybookRuns } from './playbook-runs.js';

const text = (value: unknown) => (typeof value === 'string' ? value : null);

/** instance.deploy: runs a build as its branch's instance. */
@Injectable()
export class InstanceDeploy {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly secrets: SecretBox,
    private readonly alerts: AlertsService,
  ) {}

  async run({ buildId, runId }: InstanceDeployJob): Promise<void> {
    if (!(await this.runs.claim(runId))) return;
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

    await db.update(Instance, instance.id, { status: 'deploying' });
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_deploy',
      async (log) => ({
        ...this.vars(build, branch, instance, project),
        ...(await this.database(branch, instance, log)),
      }),
    );
    await this.runs.finish(runId, outcome);

    if (!outcome.ok) {
      await db.update(Instance, instance.id, { status: 'failed' });
      await this.alerts.runFailed(runId);
      return;
    }
    const commit = text(outcome.result?.commit);
    const message = text(outcome.result?.commit_message);
    await db.update(Build, build.id, {
      ...(commit ? { commit } : {}),
      ...(message ? { commitMessage: message.slice(0, 500) } : {}),
    });
    await db.update(Instance, instance.id, {
      status: 'running',
      currentBuildId: build.id,
    });
  }

  /** The instance_deploy variables, exactly as playbook-contract.md lists them. */
  private vars(
    build: Build,
    branch: Branch,
    instance: Instance,
    project: Project,
  ): Record<string, unknown> {
    return {
      zill_instance_id: instance.id,
      zill_odoo_version: project.odooVersion,
      zill_http_port: instance.httpPort,
      zill_gevent_port: instance.geventPort,
      zill_repo_url: project.gitUrl,
      zill_repo_branch: branch.name,
      zill_repo_commit: build.commit ?? '',
      // Public HTTPS repositories need no key.
      zill_deploy_key: isHttpsUrl(project.gitUrl)
        ? ''
        : this.secrets.decrypt(project.deployPrivateKey),
      zill_hostname: instance.hostname,
      zill_tls: project.team.tls,
      zill_tls_email: project.team.tlsEmail ?? '',
      // Production sends real mail; every other stage's is caught (T-033).
      zill_mail_catcher: branch.stage !== 'production',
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
      log(`Zill: building staging with a fresh database: ${why}.`);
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
  ) {}

  async run({ instanceId, runId }: InstanceRemoveJob): Promise<void> {
    if (!(await this.runs.claim(runId))) return;
    const db = this.dataSource.manager;
    const instance = await db.findOneBy(Instance, { id: instanceId });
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
    if (!outcome.ok) {
      await db.update(Instance, instance.id, { status: 'failed' });
      await this.alerts.runFailed(runId);
      return;
    }
    // Deleting the branch deletes its instance and builds too (ON DELETE CASCADE).
    await db.delete(Branch, instance.branchId);
  }
}
