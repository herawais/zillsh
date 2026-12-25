import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import { converge } from '../../modules/instances/convergence.js';
import {
  domainNames,
  domainsVars,
} from '../../modules/instances/domain-rules.js';
import {
  domainsOf,
  recordCertificates,
} from '../../modules/instances/domains-store.js';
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
import { Backup } from '../../modules/backups/entities.js';
import { BackupStores } from '../../modules/backups/stores.js';
import {
  DomainChallenges,
  type RunChallenges,
} from '../../modules/integrations/challenges.js';
import { LoginKeys } from '../../modules/login-links/login-keys.js';
import { loginReadyAfter } from '../../modules/login-links/rules.js';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server } from '../../modules/servers/entities.js';
import { chosenKeys } from '../../modules/submodule-keys/chosen-keys.js';
import { Team } from '../../modules/teams/entities.js';
import type { InstanceRemoveJob, InstanceUpdateJob } from '../jobs.js';
import { clusterFolderHint, InstanceBackup } from './backup-jobs.js';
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
 * its next update creates it, or restores its backup again for one started
 * from a backup (decision 0015).
 */
@Injectable()
export class InstanceUpdate {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly secrets: SecretBox,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
    private readonly challenges: DomainChallenges,
    private readonly loginKeys: LoginKeys,
    private readonly stores: BackupStores,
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
    // instance_deploy would start a stopped instance (T-089). The API stores
    // no update for one; this holds whatever path gets one here.
    if (instance.status === 'removing' || instance.status === 'stopped') {
      await this.dataSource.query(
        'UPDATE runs SET log = log || $2 WHERE id = $1',
        [
          runId,
          instance.status === 'removing'
            ? 'Zillsh: the instance is being removed, so this update did not run.\n'
            : 'Zillsh: the instance is stopped, so this update did not run. Start it first.\n',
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

    // A new instance from a backup (decision 0015): read from its own storage.
    const backup =
      update.database === 'restore' && update.backupId
        ? await db.findOne(Backup, {
            where: { id: update.backupId },
            relations: { storage: true },
          })
        : null;
    if (update.database === 'restore' && !backup) {
      await this.dataSource.query(
        'UPDATE runs SET log = log || $2 WHERE id = $1',
        [
          runId,
          'Zillsh: the backup this instance starts from was deleted, so it did not run. Remove the instance, and start a new one from another backup.\n',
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
    const subject = updateSubject(
      update,
      instance.name,
      source?.name ?? backup?.sourceName,
    );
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
        // The source of a copy, or the backup's instance.
        relatedInstanceId:
          update.copyFromId ?? backup?.sourceInstanceId ?? null,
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
    // The applied settings files, and the domains, also fixed now.
    const settings = await appliedVersions(db, instance.id);
    const domains = await domainsOf(db, instance.id);
    await db.update(Update, update.id, { repositories: deploying });
    await this.dataSource.query(
      `UPDATE instances SET status = $2 WHERE id = $1 AND status <> 'removing'`,
      [instance.id, instance.currentUpdateId ? 'updating' : 'creating'],
    );
    await changed();
    await record('update.started', `${subject} started`);

    let challenges: RunChallenges['challenges'] = {};
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_deploy',
      async (log) => {
        // The zones now (decision 0012, M21); the token only in vars.json.
        // In the cluster, certificates aren't certbot's (decision 0017, point 20).
        const proof: RunChallenges =
          server.kind === 'cluster'
            ? { challenges: {}, token: null }
            : await this.challenges.forRun(
                team,
                domainNames(instance.hostname, domains),
                log,
              );
        challenges = proof.challenges;
        const submoduleKeys = await chosenKeys(
          db,
          this.secrets,
          team.id,
          plan.map(({ repository }) => repository),
        );
        return {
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
            // Those it chose, and no other of the team's (decision 0018).
            submodule_keys: submoduleKeys.get(repository.id) ?? [],
          })),
          // Every domain: without zill_domains a deploy deletes the others' certificates.
          ...domainsVars(instance.hostname, domains, challenges),
          ...(proof.token ? { zill_cloudflare_token: proof.token } : {}),
          zill_tls: team.tls,
          zill_tls_email: team.tlsEmail ?? '',
          zill_database: update.database,
          ...(update.database === 'copy'
            ? { zill_copy_from: update.copyFromId }
            : {}),
          // The backup's database and filestore, unpacked in place of
          // creating one; neutralized off production (zill_mail_catcher).
          ...(backup
            ? {
                zill_backup_key: backup.key,
                zill_backup_filestore: backup.filestore,
                ...(await this.stores.playbookVars(backup.storage, server)),
              }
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
          // Zillsh's login key: odoo.conf gets the login lines (M22).
          zill_login_public_key: await this.loginKeys.publicKey(),
        };
      },
      {
        onStep: () =>
          void this.activity.changed(team.id, {
            kind: 'update',
            id: update.id,
            instanceId: instance.id,
          }),
      },
    );
    if (!outcome.ok && backup)
      await clusterFolderHint(this.dataSource, runId, backup.storage, server);
    await this.runs.finish(runId, outcome);

    if (!outcome.ok) {
      // A deploy doesn't roll back: links wait for the next run that succeeds.
      await this.dataSource.query(
        `UPDATE instances SET status = $2, login_ready = $3 WHERE id = $1 AND status <> 'removing'`,
        [
          instance.id,
          instance.currentUpdateId ? 'running' : 'failed',
          loginReadyAfter('instance_deploy', outcome),
        ],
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
        `UPDATE instances SET current_update_id = $2, managed_conf = $3, login_ready = $4,
           status = CASE WHEN status = 'removing' THEN status ELSE 'running' END
         WHERE id = $1`,
        [
          instance.id,
          update.id,
          text(result.odoo_conf_managed),
          loginReadyAfter('instance_deploy', outcome),
        ],
      );
      await recordCertificates(manager, instance.id, result.domains, {
        challenges,
      });
    });
    await changed();
    await this.activity.changed(team.id, { kind: 'domains', id: instance.id });
    for (const r of deployed)
      await this.activity.changed(team.id, {
        kind: 'repository',
        id: r.id,
        instanceId: instance.id,
      });
    if (update.database === 'create' || update.database === 'restore')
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

/**
 * instance.remove: removes an instance from its server, then forgets it with
 * its repositories and updates. Its choices (T-089): a final backup first,
 * which stops the removal when it fails; the database and the filestore kept
 * on the server; the instance's backups deleted once it is gone.
 */
@Injectable()
export class InstanceRemove {
  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
    private readonly backups: InstanceBackup,
  ) {}

  async run(job: InstanceRemoveJob): Promise<void> {
    const { instanceId, runId } = job;
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const instance = await db.findOneBy(Instance, { id: instanceId });
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    if (!instance || !server) {
      // Its backup has nothing to copy: it fails, and no longer waits.
      if (job.finalBackupId)
        await this.finalBackup(job.finalBackupId, instanceId);
      await this.runs.finish(runId, { ok: !instance, unreachable: false }); // already gone: nothing to do
      return;
    }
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
    const note = (line: string) =>
      this.dataSource.query('UPDATE runs SET log = log || $2 WHERE id = $1', [
        runId,
        `Zillsh: ${line}\n`,
      ]);

    // The final backup, on this job's turn on the server: nothing runs
    // between it and the removal.
    if (
      job.finalBackupId &&
      !(await this.finalBackup(job.finalBackupId, instance.id))
    ) {
      await note(
        `the final backup failed, so ${instance.name} was not removed. It stays as it was.`,
      );
      await this.runs.finish(runId, { ok: false, unreachable: false });
      await this.dataSource.query(
        `UPDATE instances SET status = $3
         WHERE id = $1 AND removal_run_id = $2 AND status = 'removing'`,
        [instance.id, runId, job.statusBefore ?? 'running'],
      );
      await this.activity.changed(teamId, {
        kind: 'instance',
        id: instance.id,
      });
      await record(
        'instance.removal_failed',
        `Removal of ${instance.name} stopped: its final backup failed. It stays as it was`,
        instanceLink(teamId, instance.id),
      );
      return;
    }

    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_remove',
      () => ({
        zill_instance_id: instance.id,
        zill_hostname: instance.hostname,
        ...(job.keepDatabase && { zill_keep_database: true }),
        ...(job.keepFilestore && { zill_keep_filestore: true }),
      }),
    );
    await this.runs.finish(runId, outcome);
    const kept = keptParts(outcome.result);
    if (!outcome.ok) {
      // Partly removed, maybe: removing it again finishes the job.
      // Its odoo.conf or site may be gone: no login links until a deploy.
      await db.update(Instance, instance.id, {
        status: 'failed',
        loginReady: false,
      });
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
    if (kept.length)
      await note(`${instance.name} removed: ${kept.join('; ')}.`);
    // Before the instance goes, while its backups still name it.
    let deleted = '';
    if (job.deleteBackups)
      deleted = await this.backups.deleteOf(instance.id, teamId).then(
        (count) => `its ${count} backup(s) deleted`,
        (error: Error) =>
          `its backups not deleted: ${error.message}. They stay in the list`,
      );
    if (deleted) await note(`${instance.name}: ${deleted}.`);
    // Its repositories, updates and size readings go with it (ON DELETE
    // CASCADE); its backups stay unless deleted above.
    await db.delete(Instance, instance.id);
    await this.activity.changed(teamId, { kind: 'instance', id: instance.id });
    await record(
      'instance.removed',
      [`${instance.name} removed`, ...kept, deleted].filter(Boolean).join('; '),
      null,
    );
  }

  /**
   * Runs the removal's final backup; whether it succeeded. Only a backup of
   * the instance being removed: its source's id stays once the instance is gone.
   */
  private async finalBackup(
    backupId: string,
    sourceInstanceId: string,
  ): Promise<boolean> {
    const db = this.dataSource.manager;
    const backup = await db.findOneBy(Backup, {
      id: backupId,
      sourceInstanceId,
    });
    if (!backup?.runId) return false;
    await this.backups.run({ backupId, runId: backup.runId });
    return (await db.findOneBy(Backup, { id: backupId }))?.status === 'success';
  }
}

/**
 * What instance_remove's result says it kept, as Activity and the run's log
 * name it: "database kept as zill_k3x9m2pa_removed_20261213, owned by
 * postgres", "filestore kept in /opt/zill/removed/…/filestore, owned by root".
 */
export function keptParts(result?: Record<string, unknown>): string[] {
  const database = text(result?.kept_database);
  const filestore = text(result?.kept_filestore);
  return [
    ...(database ? [`database kept as ${database}, owned by postgres`] : []),
    ...(filestore ? [`filestore kept in ${filestore}, owned by root`] : []),
  ];
}
