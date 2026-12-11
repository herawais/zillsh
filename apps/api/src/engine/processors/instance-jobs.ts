import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import { converge } from '../../modules/instances/convergence.js';
import {
  type Duplicate,
  Instance,
  Repository,
  Update,
  type UpdateRepository,
} from '../../modules/instances/entities.js';
import { isHttpsUrl, repositoryName } from '../../modules/instances/git.js';
import {
  appliedVersions,
  runTexts,
} from '../../modules/instances/settings-store.js';
import {
  instanceLink,
  updateLink,
  updateSubject,
} from '../../modules/instances/views.js';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import { Team } from '../../modules/teams/entities.js';
import type { InstanceRemoveJob, InstanceUpdateJob } from '../jobs.js';
import { PlaybookRuns } from './playbook-runs.js';

const text = (value: unknown) => (typeof value === 'string' ? value : null);
const texts = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : [];
/** A repository's `requirements`: the repository's to choose, NUL included, which Postgres text refuses. */
export const requirementsOf = (value: unknown) =>
  typeof value === 'string'
    ? value.replaceAll('\u0000', '').slice(0, 64 * 1024)
    : null;

function duplicatesOf(value: unknown): Duplicate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((d: unknown) => {
    const { module, repositories } = (d ?? {}) as Record<string, unknown>;
    return typeof module === 'string'
      ? [{ module, repositories: texts(repositories) }]
      : [];
  });
}

/**
 * instance.update: runs one update of an instance with instance_deploy, then
 * records what it deployed. A failed update leaves an instance that has a
 * database running as it was; one that never got a database is `failed`, and
 * its next update creates it.
 */
@Injectable()
export class InstanceUpdate {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly secrets: SecretBox,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
  ) {}

  async run(job: InstanceUpdateJob): Promise<void> {
    try {
      await this.process(job);
    } finally {
      // A creation's admin password lives only until its run ends, whatever the outcome.
      await this.dataSource.query(
        'UPDATE updates SET admin_password = NULL WHERE id = $1 AND admin_password IS NOT NULL',
        [job.updateId],
      );
    }
  }

  private async process({ updateId, runId }: InstanceUpdateJob) {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const update = await db.findOneBy(Update, { id: updateId });
    const instance =
      update && (await db.findOneBy(Instance, { id: update.instanceId }));
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    const team =
      instance && (await db.findOneBy(Team, { id: instance.teamId }));
    if (!update || !instance || !server || !team) {
      await this.runs.finish(runId, { ok: false, unreachable: false });
      return;
    }
    const changed = () =>
      this.activity.changed(team.id, { kind: 'instance', id: instance.id });
    if (instance.status === 'removing') {
      await this.dataSource.query(
        'UPDATE runs SET log = log || $2 WHERE id = $1',
        [
          runId,
          'Zillsh: the instance is being removed, so this update did not run.\n',
        ],
      );
      await this.runs.finish(runId, { ok: false, unreachable: false });
      await changed();
      return;
    }
    // A creation's admin password, still encrypted: decrypted only into vars.json.
    const storedPassword =
      update.database === 'create'
        ? ((
            (await this.dataSource.query(
              'SELECT admin_password FROM updates WHERE id = $1',
              [update.id],
            )) as { admin_password: string | null }[]
          )[0]?.admin_password ?? null)
        : null;
    if (update.database === 'create' && !storedPassword) {
      await this.dataSource.query(
        'UPDATE runs SET log = log || $2 WHERE id = $1',
        [
          runId,
          "Zillsh: this creation's admin password is gone, so it did not run. Update now creates the database with a new one.\n",
        ],
      );
      await this.runs.finish(runId, { ok: false, unreachable: false });
      await this.dataSource.query(
        `UPDATE instances SET status = CASE WHEN current_update_id IS NULL THEN 'failed' ELSE 'running' END
         WHERE id = $1 AND status <> 'removing'`,
        [instance.id],
      );
      await changed();
      return;
    }

    const source = update.copyFromId
      ? await db.findOneBy(Instance, { id: update.copyFromId })
      : null;
    const subject = updateSubject(update, instance.name, source?.name);
    const record = (
      kind:
        | 'update.started'
        | 'update.succeeded'
        | 'update.failed'
        | 'instance.created',
      message: string,
    ) =>
      this.activity.record({
        teamId: team.id,
        kind,
        message,
        link: updateLink(team.id, instance.id, update.id),
        instanceId: instance.id,
        relatedInstanceId: update.copyFromId,
        serverId: server.id,
        actorId: claimed.actorId,
      });

    // What it deploys, fixed now: later changes wait for the next update.
    const plan = converge(
      update,
      await db.findBy(Repository, { instanceId: instance.id }),
    );
    const deploying: UpdateRepository[] = plan.map(
      ({ repository, commit }) => ({
        id: repository.id,
        name: repositoryName(repository.url),
        branch: repository.branch,
        commit,
        commitMessage: null,
      }),
    );
    // The applied settings files, also fixed now.
    const settings = await appliedVersions(db, instance.id);
    await db.update(Update, update.id, { repositories: deploying });
    await this.dataSource.query(
      `UPDATE instances SET status = $2 WHERE id = $1 AND status <> 'removing'`,
      [instance.id, instance.currentUpdateId ? 'updating' : 'creating'],
    );
    await changed();
    await record('update.started', `${subject} started`);

    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_deploy',
      () => ({
        zill_instance_id: instance.id,
        zill_odoo_version: instance.odooVersion,
        zill_http_port: instance.httpPort,
        zill_gevent_port: instance.geventPort,
        zill_repositories: plan.map(({ repository, commit }) => ({
          id: repository.id,
          url: repository.url,
          branch: repository.branch,
          commit,
          // Public HTTPS repositories need no key.
          deploy_key: isHttpsUrl(repository.url)
            ? ''
            : this.secrets.decrypt(repository.deployPrivateKey),
          kind: repository.kind,
        })),
        zill_hostname: instance.hostname,
        zill_tls: team.tls,
        zill_tls_email: team.tlsEmail ?? '',
        zill_database: update.database,
        ...(update.database === 'copy'
          ? { zill_copy_from: update.copyFromId }
          : {}),
        ...(update.database === 'create'
          ? {
              zill_language: instance.language,
              zill_country: instance.country,
              zill_demo: instance.demo,
              // Kept encrypted on the update until this run ends; only ever in vars.json.
              zill_admin_password: this.secrets.decrypt(
                storedPassword as string,
              ),
            }
          : {}),
        zill_upgrade: update.upgrade,
        // Production sends real mail; every other instance's is caught.
        zill_mail_catcher: !instance.production,
        // The applied files; smtp_* lines only once mail is sent (production).
        ...runTexts(settings, this.secrets, !instance.production),
      }),
      {
        onStep: () =>
          void this.activity.changed(team.id, {
            kind: 'update',
            id: update.id,
            instanceId: instance.id,
          }),
      },
    );
    await this.runs.finish(runId, outcome);

    if (!outcome.ok) {
      await this.dataSource.query(
        `UPDATE instances SET status = $2 WHERE id = $1 AND status <> 'removing'`,
        [instance.id, instance.currentUpdateId ? 'running' : 'failed'],
      );
      await changed();
      await this.alerts.runFailed(runId);
      await record('update.failed', `${subject} failed`);
      return;
    }

    const result = outcome.result ?? {};
    const reported = new Map(
      (Array.isArray(result.repositories) ? result.repositories : []).map(
        (r: unknown) => {
          const fields = (r ?? {}) as Record<string, unknown>;
          return [text(fields.id), fields] as const;
        },
      ),
    );
    const deployed = deploying.map((r, i) => {
      const fields = reported.get(r.id);
      return {
        ...r,
        commit: text(fields?.commit) ?? r.commit,
        commitMessage: text(fields?.commit_message)?.slice(0, 500) ?? null,
        requirements: requirementsOf(fields?.requirements),
        usedTarget: plan[i].repository.target,
      };
    });
    await this.dataSource.transaction(async (manager) => {
      for (const r of deployed) {
        if (!/^[0-9a-f]{40}$/.test(r.commit)) continue;
        // Pinned to what it deployed, unless a push or a branch change since
        // the run started gave it a new target for the next update.
        await manager.query(
          `UPDATE repositories SET deployed_commit = $2, deployed_message = $3,
             deployed_at = now(), requirements = coalesce($4, requirements),
             target = CASE WHEN target IS NOT DISTINCT FROM $5 AND branch = $6
                           THEN $2 ELSE target END
           WHERE id = $1 AND instance_id = $7`,
          [
            r.id,
            r.commit,
            r.commitMessage,
            r.requirements,
            r.usedTarget,
            r.branch,
            instance.id,
          ],
        );
      }
      await manager.update(Update, update.id, {
        repositories: deployed.map(
          ({ id, name, branch, commit, commitMessage }) => ({
            id,
            name,
            branch,
            commit,
            commitMessage,
          }),
        ),
        duplicates: duplicatesOf(result.duplicates),
        skippedUpgrades: texts(result.skipped_upgrades),
      });
      await manager.query(
        `UPDATE instances SET current_update_id = $2, managed_conf = $3,
           status = CASE WHEN status = 'removing' THEN status ELSE 'running' END
         WHERE id = $1`,
        [instance.id, update.id, text(result.odoo_conf_managed)],
      );
    });
    await changed();
    for (const r of deployed)
      await this.activity.changed(team.id, {
        kind: 'repository',
        id: r.id,
        instanceId: instance.id,
      });
    if (update.database === 'create')
      await record('instance.created', `${instance.name} created`);
    else await record('update.succeeded', `${subject} succeeded`);
    // After the update's bookkeeping. Never throws.
    await this.alerts.succeeded({
      kind: 'update_succeeded',
      instanceId: instance.id,
      updateId: update.id,
    });
  }
}

/** instance.remove: removes an instance from its server, then forgets it with its repositories and updates. */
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
    const { teamId } = instance;
    const record = (
      kind: 'instance.removed' | 'instance.removal_failed',
      message: string,
      link: string | null,
    ) =>
      this.activity.record({
        teamId,
        kind,
        message,
        link,
        instanceId: instance.id,
        serverId: server.id,
        actorId: claimed.actorId,
      });
    if (!outcome.ok) {
      // Partly removed, maybe: removing it again finishes the job.
      await db.update(Instance, instance.id, { status: 'failed' });
      await this.activity.changed(teamId, {
        kind: 'instance',
        id: instance.id,
      });
      await this.alerts.runFailed(runId, instance.name);
      await record(
        'instance.removal_failed',
        `Removal of ${instance.name} failed`,
        instanceLink(teamId, instance.id),
      );
      return;
    }
    // Its repositories and updates go with it (ON DELETE CASCADE); its backups stay.
    await db.delete(Instance, instance.id);
    await this.activity.changed(teamId, { kind: 'instance', id: instance.id });
    await record('instance.removed', `${instance.name} removed`, null);
  }
}
