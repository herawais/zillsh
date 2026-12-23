import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type {
  V1Deployment,
  V1Job,
  V1Pod,
  V1Secret,
} from '@kubernetes/client-node';
import { DataSource } from 'typeorm';
import { domainsVars } from '../../modules/instances/domain-rules.js';
import { domainsOf } from '../../modules/instances/domains-store.js';
import {
  type ClusterState,
  Instance,
  Repository,
} from '../../modules/instances/entities.js';
import { isHttpsUrl } from '../../modules/instances/git.js';
import { domainProblem } from '../../modules/instances/rules.js';
import { linesOf } from '../../modules/instances/settings-files.js';
import {
  appliedVersions,
  runTexts,
} from '../../modules/instances/settings-store.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { issuesCertificates } from '../../modules/servers/not-a-cluster.js';
import { loadEngineConfig } from '../engine.config.js';
import {
  ClusterClient,
  type ClusterConnection,
  ClusterError,
  type ObjectRef,
} from './cluster-client.js';
import {
  type Certificate,
  certificatesIn,
  pendingReasons,
  tlsSecretsOf,
} from './certificates.js';
import { type OdooConf, odooConf } from './instance-files.js';
import {
  INSTANCE,
  InstanceObjects,
  KINDS,
  labelsOf,
  partOf,
  type PodsOf,
  refs,
  RUN,
  tlsNameOf,
} from './instance-objects.js';
import {
  CheckFailed,
  checkImage,
  followJob,
  poll,
  tail,
  whyWaiting,
} from './pods.js';

/** How often a run asks Kubernetes, and how long it waits for each thing. Tests shorten them. */
export const TIMING = {
  pollMs: 1000,
  /** For a pod to start: its image may have to be downloaded. */
  startMs: 10 * 60_000,
  /** For Odoo to answer once its container runs, as on a server. */
  odooMs: 3 * 60_000,
  /** For pods to stop, and for what is deleted to be gone. */
  goneMs: 5 * 60_000,
  /** For CloudNativePG: it tries again 30 seconds after a failure. */
  postgresMs: 2 * 60_000,
  /** For cert-manager: a good domain takes it about 20 seconds, a bad one for ever. */
  certificateMs: 60_000,
  /** Between tries to put an interrupted instance right. */
  retryMs: 30_000,
};
const RECOVERY_TRIES = 20;
/** Odoo's lines a failure shows, as on a server. */
const LAST_LINES = 40;
const MAX_LINE = 10_000;
const MASK = '********';

/** The variables of the playbooks (playbook-contract.md) that count in a cluster. */
interface Vars {
  zill_instance_id: string;
  zill_hostname: string;
  /** The main domain among them, serving. */
  zill_domains: { name: string; redirect: boolean }[];
  zill_odoo_version: string;
  zill_repositories: (ClusterState['repositories'][number] & {
    deploy_key: string;
  })[];
  zill_database: 'create' | 'keep' | 'copy' | 'restore';
  zill_language: string;
  zill_country: string;
  zill_demo: boolean;
  zill_admin_password: string;
  zill_upgrade: 'none' | 'all' | string[];
  zill_mail_catcher: boolean;
  zill_odoo_conf: string;
  zill_requirements: string;
  zill_keep_database?: boolean;
  zill_keep_filestore?: boolean;
}

/** A domain in a run's result, as the playbooks report it. */
interface DomainResult {
  name: string;
  certificate: 'issued' | 'failed' | 'none';
  expires_at: string | null;
  error: string | null;
}

/**
 * Whether a domain goes over HTTPS. One that had its certificate (`recorded`)
 * keeps it while cert-manager replaces it, as after a change of the issuer,
 * until it ends.
 */
const served = (certificate: Certificate | undefined, recorded: boolean) =>
  !!certificate &&
  (certificate.ready ||
    (recorded && (certificate.expiresAt?.getTime() ?? 0) > Date.now()));

/** What fetch reported: Zillsh's own script ran it, but the repositories chose the words. */
interface Fetched {
  odoo_commit: string;
  known_hosts: string;
  repositories: { id: string; commit: string }[];
  duplicates: unknown;
}

/** The instance a run is about, by what names the run. */
export const INSTANCE_OF_RUN = `coalesce(
  (SELECT u.instance_id FROM updates u WHERE u.run_id = r.id LIMIT 1),
  (SELECT v.instance_id FROM settings_versions v WHERE v.run_id = r.id LIMIT 1),
  (SELECT i.id FROM instances i
   WHERE r.id IN (i.restart_run_id, i.removal_run_id, i.domains_run_id) LIMIT 1))`;

/** Kubernetes could not be reached before the run changed anything. */
export class ClusterUnreachable extends Error {}

/**
 * Carries out an instance's runs in the cluster Zillsh runs in (decision
 * 0017). It takes a playbook's name and variables and gives back the result
 * that playbook would, so that everything around a run is one piece of code
 * for servers and clusters (PlaybookRuns). It throws an Error for the user
 * when a run fails.
 */
@Injectable()
export class ClusterInstances implements OnModuleDestroy {
  private readonly logger = new Logger(ClusterInstances.name);
  private readonly engine = loadEngineConfig();
  timing = TIMING;
  /** Instances being put right after an interrupted run: their next runs wait. */
  readonly recovering = new Set<string>();
  private closing = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly client: ClusterClient,
  ) {}

  onModuleDestroy() {
    this.closing = true;
  }

  async run(
    runId: string,
    playbook: string,
    vars: Record<string, unknown>,
    line: (line: string) => void,
  ): Promise<Record<string, unknown>> {
    const carry = await this.carrier(
      vars as unknown as Vars,
      runId,
      line,
    ).catch((error: unknown) => {
      if (error instanceof ClusterError && error.code === null)
        throw new ClusterUnreachable(error.message);
      throw error;
    });
    switch (playbook) {
      case 'instance_deploy':
        return carry.deploy();
      case 'instance_configure':
        return carry.configure();
      case 'instance_domains':
        return carry.domains();
      case 'instance_stop':
        return carry.stop();
      case 'instance_start':
        return carry.start();
      case 'instance_remove':
        return carry.remove();
      default:
        throw new CheckFailed(
          `Zillsh can't run ${playbook} in a cluster yet: it needs a server`,
        );
    }
  }

  /** Every instance's certificates, by name (tlsNameOf). Throws a ClusterError. */
  async certificates(): Promise<Map<string, Certificate>> {
    return (
      (await certificatesIn(this.client.connect(), INSTANCE)) ??
      new Map<string, Certificate>()
    );
  }

  private async carrier(
    vars: Vars,
    runId: string,
    line: (line: string) => void,
  ) {
    const instance = await this.dataSource.manager.findOneByOrFail(Instance, {
      id: vars.zill_instance_id,
    });
    const cluster = this.client.connect();
    const run = new InstanceRun(
      cluster,
      this.dataSource,
      this.secrets,
      this.engine,
      this.timing,
      instance,
      runId,
      vars,
      line,
    );
    await run.clear();
    return run;
  }

  /**
   * After Zillsh restarted: deletes what the interrupted runs left in the
   * cluster, and brings each instance back to what is recorded of it. In the
   * background, trying again while Kubernetes doesn't answer; the instance's
   * next run waits for it, and deletes leftovers itself before anything else.
   */
  async recover(runIds: string[]): Promise<void> {
    const rows = (await this.dataSource.query(
      `SELECT r.id, r.playbook, ${INSTANCE_OF_RUN} AS instance_id
       FROM runs r JOIN servers s ON s.id = r.server_id AND s.kind = 'cluster'
       WHERE r.id = ANY($1)`,
      [runIds],
    )) as { id: string; playbook: string; instance_id: string | null }[];
    const found = rows.filter((row) => row.instance_id !== null);
    for (const row of found) this.recovering.add(row.instance_id!);
    await Promise.all(
      found.map(async (row) => {
        try {
          await this.recoverOne(row.instance_id!, row.id, row.playbook);
        } catch (error) {
          this.logger.error(
            `Instance ${row.instance_id} could not be put right after run ${row.id} was interrupted: ${(error as Error).message}`,
          );
        } finally {
          this.recovering.delete(row.instance_id!);
        }
      }),
    );
  }

  private async recoverOne(id: string, interrupted: string, playbook: string) {
    for (let tries = 1; ; tries++) {
      try {
        // A new id: pods the interrupted run started must not pass for these.
        const run = await this.carrier(
          { zill_instance_id: id } as Vars,
          randomUUID(),
          () => undefined,
        );
        if (playbook !== 'instance_remove') await run.restore(interrupted);
        this.logger.log(
          `Instance ${id}: deleted what run ${interrupted} left in the cluster`,
        );
        return;
      } catch (error) {
        const passing = error instanceof ClusterError && error.code === null;
        if (!passing || tries >= RECOVERY_TRIES || this.closing) throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, this.timing.retryMs),
        );
      }
    }
  }
}

/** What an instance should be in the cluster. */
interface Desired extends PodsOf {
  hostname: string;
  domains: Vars['zill_domains'];
  conf: OdooConf;
}

/** One run on one instance. */
class InstanceRun {
  private readonly id: string;
  private readonly objects: InstanceObjects;
  private readonly refs: ReturnType<typeof refs>;
  /** Never shown in the log, whatever prints them. */
  private readonly hidden: string[];

  constructor(
    private readonly cluster: ClusterConnection,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly engine: ReturnType<typeof loadEngineConfig>,
    private readonly timing: typeof TIMING,
    private readonly instance: Instance,
    private readonly runId: string,
    private readonly vars: Vars,
    private readonly print: (line: string) => void,
  ) {
    this.id = instance.id;
    this.objects = this.objectsOf(runId);
    this.refs = refs(this.id);
    this.hidden = secretsIn(vars);
  }

  private objectsOf = (runId: string) =>
    new InstanceObjects(this.cluster.config, this.id, runId);

  // --- the runs --------------------------------------------------------------

  /**
   * As instance_deploy. Until the release is built, nothing has changed. Then
   * Odoo stops, and from there a failure is not undone, as on a server: the
   * new release is the instance's, and its next update or restart uses it.
   */
  async deploy(): Promise<Record<string, unknown>> {
    const { vars } = this;
    const create = vars.zill_database === 'create';
    if (!create && vars.zill_database !== 'keep')
      throw new CheckFailed(
        "Zillsh can't copy or restore an instance in a cluster yet: it needs a server",
      );
    if (!create && !(await this.cluster.get(this.refs.database)))
      throw new CheckFailed(
        `The database of ${this.instance.name} is gone from the cluster, so nothing was changed. Remove the instance and create a new one`,
      );
    await this.prepare();
    const { state, fetched } = await this.build(
      vars.zill_repositories,
      vars.zill_odoo_version,
      // Odoo's commit is the first build's for good, as a server keeps its checkout's.
      this.instance.cluster?.odooCommit ?? '',
    );

    await this.stopOdoo();
    if (create) await this.newDatabase();
    await this.record(state);
    const desired = this.desired(vars, state);
    await this.applyConf(desired);
    const upgrade = vars.zill_upgrade ?? 'none';
    let filled: Record<string, unknown> = {};
    if (create || upgrade !== 'none')
      filled = await this.fillDatabase(desired, {
        ...(create && {
          create: {
            language: vars.zill_language,
            country: vars.zill_country,
            demo: vars.zill_demo,
          },
        }),
        upgrade,
      });

    this.step('Start Odoo');
    await this.odooAnswers(await this.startOdoo(desired));
    const domains = await this.serve(desired, { wait: 'new' });
    await this.forget();
    const asked = Array.isArray(upgrade) ? upgrade : [];
    return {
      repositories: fetched.repositories,
      duplicates: fetched.duplicates,
      database: create ? 'created' : 'kept',
      // From a pod that ran the instance's code: only what was asked can be skipped.
      skipped_upgrades: Array.isArray(filled.skipped_upgrades)
        ? asked.filter((module) =>
            (filled.skipped_upgrades as unknown[]).includes(module),
          )
        : [],
      url: urlOf(desired, domains),
      ...this.reported(desired, domains),
    };
  }

  /**
   * As instance_configure: new settings, or a restart when nothing changed.
   * Other Python requirements need a new release, of the same commits. A new
   * pod answers before the old one stops; if it doesn't, the old one stays.
   */
  async configure(): Promise<Record<string, unknown>> {
    const current = this.instance.cluster;
    if (!current)
      throw new CheckFailed(
        `${this.instance.name} was never deployed in the cluster: update it first`,
      );
    let state = current;
    if (this.vars.zill_requirements !== current.requirements)
      ({ state } = await this.build(
        await this.withKeys(current.repositories),
        this.instance.odooVersion,
        current.odooCommit,
      ));

    const desired = this.desired(this.vars, state);
    const before = await this.cluster.get<V1Deployment>(this.refs.odoo);
    const beforeRun = before?.spec?.template.metadata?.labels?.[RUN];
    this.step('Restart Odoo with the settings');
    try {
      await this.applyConf(desired);
      await this.odooAnswers(await this.startOdoo(desired));
    } catch (error) {
      this.print(`${(error as Error).message}`);
      this.step('Put the previous settings back');
      const previous = await this.recorded();
      // The same objects as the run that made them: its pod, still there, stays.
      const objects = this.objectsOf(beforeRun ?? randomUUID());
      const back = await (async () => {
        await this.applyConf(previous, objects);
        await this.odooAnswers(await this.startOdoo(previous, objects));
      })().then(
        () => true,
        (failure: Error) => {
          this.print(failure.message);
          return false;
        },
      );
      const [first, ...rest] = (error as Error).message.split('\n');
      throw new CheckFailed(
        [
          back
            ? `With the new settings: ${first}. The previous settings were restored and Odoo answers again.${rest.length ? ' Its last log lines with the new settings:' : ''}`
            : `With the new settings: ${first}. Odoo doesn't answer with the previous settings either, which were restored.${rest.length ? ' Its last log lines with the new settings:' : ''}`,
          ...rest,
        ].join('\n'),
      );
    }
    if (state !== current) await this.record(state);
    const domains = await this.serve(desired);
    await this.forget();
    return this.reported(desired, domains);
  }

  /** As instance_domains: the site, the Ingress and the certificates. Never touches Odoo. */
  async domains(): Promise<Record<string, unknown>> {
    const desired = await this.recorded();
    const domains = await this.serve(desired, {
      stopped: this.instance.status === 'stopped',
      wait: 'all',
    });
    return { url: urlOf(desired, domains), domains };
  }

  /** As instance_stop: Zillsh's page first, then no Odoo. */
  async stop(): Promise<Record<string, unknown>> {
    const desired = await this.recorded();
    this.step('Answer with the stopped page');
    await this.serve(desired, { stopped: true });
    await this.stopOdoo();
    return {};
  }

  /** As instance_start: the site goes to Odoo again before Odoo answers. */
  async start(): Promise<Record<string, unknown>> {
    const desired = await this.recorded();
    this.step('Start Odoo');
    await this.applyConf(desired);
    const generation = await this.startOdoo(desired);
    await this.serve(desired);
    this.step('Wait until Odoo answers');
    await this.odooAnswers(generation);
    await this.forget();
    return {};
  }

  /**
   * As instance_remove: everything with the instance's label, in an order
   * that Kubernetes and Postgres accept. Safe to run again.
   */
  async remove(): Promise<Record<string, unknown>> {
    if (this.vars.zill_keep_database || this.vars.zill_keep_filestore)
      throw new CheckFailed(
        "Zillsh can't keep a cluster instance's database or files yet, so nothing was removed",
      );
    const removeAll = async (kinds: readonly string[]) => {
      for (const ref of await this.made(kinds)) {
        this.print(`ok: [cluster] => Deleting ${ref.kind} ${ref.name}`);
        await this.cluster.delete(ref);
      }
      const left = await this.gone(async () => this.made(kinds));
      if (left)
        throw new CheckFailed(
          `Still in the cluster after ${this.timing.goneMs / 60_000} minutes: ${left}. Remove the instance again to go on`,
        );
    };
    this.step('Delete its pods');
    await removeAll(['Ingress', 'Deployment', 'Job']);
    await this.podsGone(labelsOf(this.id));
    // One after the other: a role that still owns a database stays for minutes.
    this.step('Delete its database, then its role');
    await removeAll(['Database']);
    await removeAll(['DatabaseRole']);
    // Kubernetes deletes the certificates with the Ingress, not their Secrets.
    this.step('Delete its certificates');
    const certificates = await this.gone(async () =>
      [...((await certificatesIn(this.cluster, labelsOf(this.id))) ?? [])].map(
        ([name]) => ({ kind: 'Certificate', name }),
      ),
    );
    if (certificates)
      throw new CheckFailed(
        `Still in the cluster after ${this.timing.goneMs / 60_000} minutes: ${certificates}. Remove the instance again to go on`,
      );
    for (const name of await tlsSecretsOf(this.cluster, this.id))
      await this.cluster.delete({ apiVersion: 'v1', kind: 'Secret', name });
    this.step('Delete its volume and everything else');
    await removeAll(KINDS.map(([, kind]) => kind));
    return {};
  }

  /**
   * After an interrupted run: the instance as Zillsh records it, with the
   * settings that were applied. One that has no database yet stays off.
   */
  async restore(interrupted: string): Promise<void> {
    const { instance } = this;
    if (!instance.cluster || !instance.currentUpdateId) return;
    const desired = await this.recorded();
    const stopped = instance.status === 'stopped';
    const live = await this.cluster.get<V1Deployment>(this.refs.odoo);
    const untouched =
      live?.spec?.replicas === (stopped ? 0 : 1) &&
      live.spec.template.metadata?.labels?.[RUN] !== interrupted;
    if (!untouched) {
      await this.applyConf(desired);
      await this.startOdoo(desired, this.objects, stopped ? 0 : 1);
    }
    const held = await this.certificates();
    const recorded = await this.recordedCertificates();
    const names = desired.domains.map(({ name }) => name);
    const secure = names.filter((name) =>
      served(this.of(held, name), recorded.has(name)),
    );
    for (const object of [
      ...this.site(desired, stopped, secure).objects,
      this.objects.ingress(names, held ? names : []),
    ])
      await this.cluster.apply(object);
  }

  // --- their steps -----------------------------------------------------------

  private step(name: string) {
    this.print('');
    this.print(`TASK [${name}] ***`);
  }

  /** A line of a pod's output, or of ours, as the run's log may have it. */
  private line = (text: string) =>
    this.print(this.safe(text).slice(0, MAX_LINE));

  private safe(text: string): string {
    let safe = text.replaceAll('\0', '');
    for (const secret of this.hidden) safe = safe.replaceAll(secret, MASK);
    return safe;
  }

  /** Deletes what other runs of the instance left: their Jobs and what those read. */
  async clear(): Promise<void> {
    for (const ref of await this.made(
      ['Job', 'Secret', 'ConfigMap'],
      partOf(this.id, 'job'),
    ))
      await this.cluster.delete(ref);
    await this.podsGone(partOf(this.id, 'job'));
  }

  /** What the instance has in the cluster, of these kinds. */
  private async made(
    kinds: readonly string[],
    labels = labelsOf(this.id),
  ): Promise<ObjectRef[]> {
    const lists = await Promise.all(
      KINDS.filter(([, kind]) => kinds.includes(kind)).map(
        async ([apiVersion, kind]) =>
          (await this.cluster.list(apiVersion, kind, labels)).map((item) => ({
            apiVersion,
            kind,
            name: item.metadata!.name!,
          })),
      ),
    );
    return lists.flat();
  }

  /** Waits until nothing is left; else what is, by name. */
  private async gone(
    left: () => Promise<{ kind: string; name: string }[]>,
  ): Promise<string | null> {
    let names = '';
    const done = await poll(
      { pollMs: this.timing.pollMs, timeoutMs: this.timing.goneMs },
      async () => {
        const still = await left();
        names = still.map(({ kind, name }) => `${kind} ${name}`).join(', ');
        return still.length ? null : true;
      },
    );
    return done ? null : names;
  }

  private async podsGone(labels: string) {
    const left = await this.gone(async () =>
      (await this.cluster.pods(labels)).map((pod) => ({
        kind: 'pod',
        name: pod.metadata!.name!,
      })),
    );
    if (left)
      throw new CheckFailed(
        `Still running after ${this.timing.goneMs / 60_000} minutes: ${left}. If its node is gone, remove the node from the cluster, then try again`,
      );
  }

  private async createMissing(
    ref: ObjectRef,
    object: Parameters<ClusterConnection['create']>[0],
  ) {
    if (!(await this.cluster.get(ref))) await this.cluster.create(object);
  }

  private async prepare() {
    this.step("Prepare the instance's volume and network rules");
    await this.createMissing(
      this.refs.volume,
      this.objects.volume(this.instance.volumeGb!),
    );
    for (const policy of this.objects.policies())
      await this.cluster.apply(policy);
    // CloudNativePG makes it while the release is built.
    await this.createMissing(this.refs.role, this.objects.role());
  }

  /** Builds a release beside the running one. Throws when it can't, with nothing changed. */
  private async build(
    repositories: Vars['zill_repositories'],
    odooVersion: string,
    odooCommit: string,
  ): Promise<{ state: ClusterState; fetched: Fetched }> {
    const name = this.runId.slice(0, 8);
    const current = this.instance.cluster;
    const keys = Object.fromEntries(
      repositories.flatMap(({ id, deploy_key }) =>
        deploy_key ? [[id, deploy_key]] : [],
      ),
    );
    const requirements = this.vars.zill_requirements;
    const mirror = this.engine.packageIndexUrl;
    const { job, reads } = this.objects.build(
      {
        fetch: {
          odoo_version: odooVersion,
          odoo_commit: odooCommit,
          odoo_repo: this.engine.odooSourceUrl,
          repositories: repositories.map(
            ({ id, url, branch, commit, kind }) => ({
              id,
              url,
              branch,
              commit,
              kind,
            }),
          ),
          known_hosts: current?.knownHosts ?? '',
        },
        build: {
          release: name,
          requirements,
          keep: current ? [current.release] : [],
        },
      },
      keys,
      mirror
        ? {
            PIP_INDEX_URL: mirror,
            PIP_TRUSTED_HOST: new URL(mirror).hostname,
            UV_DEFAULT_INDEX: mirror,
          }
        : {},
      this.jobSeconds,
    );
    const results = await this.follow(job, reads);
    const fetched = parsed(results.fetch) as unknown as Fetched;
    const built = parsed(results.build);
    const commits = new Map(
      fetched.repositories.map(({ id, commit }) => [id, commit]),
    );
    // build ran the packages' code: its word counts for nothing but this.
    if (
      built.release !== name ||
      (built.arch !== 'amd64' && built.arch !== 'arm64')
    )
      throw new CheckFailed("The build's result is not one: try again");
    return {
      fetched,
      state: {
        release: name,
        arch: built.arch,
        requirements,
        odooCommit: fetched.odoo_commit,
        knownHosts: fetched.known_hosts,
        repositories: repositories.map(({ id, url, branch, commit, kind }) => ({
          id,
          url,
          branch,
          commit: commits.get(id) ?? commit,
          kind,
        })),
      },
    };
  }

  /** The repositories of the running release, with the deploy keys they have today. */
  private async withKeys(
    repositories: ClusterState['repositories'],
  ): Promise<Vars['zill_repositories']> {
    const rows = await this.dataSource.manager.findBy(Repository, {
      instanceId: this.id,
    });
    return repositories.map((repository) => {
      const row = rows.find(({ id }) => id === repository.id);
      if (!row && !isHttpsUrl(repository.url))
        throw new CheckFailed(
          `${repository.url} was detached after the last update, so its code can't be fetched to build with other Python requirements. Update the instance first`,
        );
      const key =
        row && !isHttpsUrl(row.url)
          ? this.secrets.decrypt(row.deployPrivateKey)
          : '';
      this.hidden.push(...keyLines(key));
      return { ...repository, deploy_key: key };
    });
  }

  private get jobSeconds() {
    return Math.ceil(this.engine.playbookTimeoutMs / 1000);
  }

  /** Runs a Job with what it reads, and deletes both however it ends. */
  private async follow(
    job: V1Job,
    reads: Parameters<ClusterConnection['create']>[0][],
  ) {
    const ref = {
      apiVersion: 'batch/v1',
      kind: 'Job',
      name: job.metadata!.name!,
    };
    try {
      return await followJob(
        this.cluster,
        job,
        this.line,
        {
          pollMs: this.timing.pollMs,
          startMs: this.timing.startMs,
          timeoutMs: this.engine.playbookTimeoutMs,
        },
        async (made) => {
          const owner = {
            apiVersion: 'batch/v1',
            kind: 'Job',
            name: ref.name,
            uid: made.metadata!.uid!,
          };
          // Kubernetes deletes them with the Job, should Zillsh be gone by then.
          for (const read of reads)
            await this.cluster.create({
              ...read,
              metadata: {
                ...(read.metadata as object),
                ownerReferences: [owner],
              },
            });
        },
      );
    } catch (error) {
      // Its reason may be a line the instance's code printed.
      if (error instanceof Error) error.message = this.safe(error.message);
      throw error;
    } finally {
      await this.clear().catch((error: Error) =>
        this.print(
          `[WARNING]: ${ref.name} may still be in the cluster (${error.message}). The next run deletes it`,
        ),
      );
    }
  }

  private async stopOdoo() {
    this.step('Stop Odoo');
    if (await this.cluster.get(this.refs.odoo))
      await this.cluster.scale(this.refs.odoo.name, 0);
    await this.podsGone(partOf(this.id, 'odoo'));
  }

  /** Waits for CloudNativePG to have done what a resource of its own asks. */
  private async applied(ref: ObjectRef) {
    let message = '';
    const done = await poll(
      { pollMs: this.timing.pollMs, timeoutMs: this.timing.postgresMs },
      async () => {
        const status = (await this.cluster.get(ref))?.status;
        message = typeof status?.message === 'string' ? status.message : '';
        return status?.applied === true ? true : null;
      },
    );
    if (!done)
      throw new CheckFailed(
        `CloudNativePG didn't make the ${ref.kind} ${ref.name} within ${this.timing.postgresMs / 1000} seconds${message ? `: ${tail(message)}` : ''}`,
      );
  }

  /** A new, empty database. What a creation that failed left in the last one goes with it. */
  private async newDatabase() {
    this.step('Create the database');
    await this.applied(this.refs.role);
    await this.cluster.delete(this.refs.database);
    const left = await this.gone(async () =>
      (await this.cluster.get(this.refs.database)) ? [this.refs.database] : [],
    );
    if (left)
      throw new CheckFailed(
        `The database of a creation that failed can't be deleted: ${left}`,
      );
    await this.cluster.create(this.objects.database());
    await this.applied(this.refs.database);
  }

  private async fillDatabase(
    desired: Desired,
    input: { create?: object; upgrade: Vars['zill_upgrade'] },
  ) {
    const { job, reads } = this.objects.databaseJob(
      desired,
      input,
      input.create ? this.vars.zill_admin_password : null,
      this.jobSeconds,
    );
    return parsed((await this.follow(job, reads)).database);
  }

  private desired(
    vars: Pick<
      Vars,
      'zill_hostname' | 'zill_domains' | 'zill_mail_catcher' | 'zill_odoo_conf'
    >,
    state: ClusterState,
  ): Desired {
    // They go into Nginx's configuration. Checked when they were added, too.
    for (const { name } of vars.zill_domains)
      if (domainProblem(name))
        throw new CheckFailed(`${JSON.stringify(name)} is not a domain`);
    const production = !vars.zill_mail_catcher;
    return {
      id: this.id,
      hostname: vars.zill_hostname,
      domains: vars.zill_domains,
      production,
      release: { name: state.release, arch: state.arch },
      conf: odooConf(this.id, {
        databaseHost: `${this.cluster.config.postgres}-rw`,
        production,
        own: vars.zill_odoo_conf,
      }),
    };
  }

  /** The instance as Zillsh records it: its release, its applied settings, its main domain. */
  private async recorded(): Promise<Desired> {
    const db = this.dataSource.manager;
    const { instance } = this;
    if (!instance.cluster)
      throw new CheckFailed(
        `${instance.name} was never deployed in the cluster: update it first`,
      );
    const mailCatcher = !instance.production;
    const texts = runTexts(
      await appliedVersions(db, this.id),
      this.secrets,
      mailCatcher,
    );
    this.hidden.push(...confSecrets(texts.zill_odoo_conf));
    return this.desired(
      {
        ...domainsVars(instance.hostname, await domainsOf(db, this.id)),
        zill_mail_catcher: mailCatcher,
        zill_odoo_conf: texts.zill_odoo_conf,
      },
      instance.cluster,
    );
  }

  private async record(state: ClusterState) {
    await this.dataSource.query(
      'UPDATE instances SET cluster = $2::jsonb WHERE id = $1',
      [this.id, JSON.stringify(state)],
    );
    this.instance.cluster = state;
  }

  /** odoo.conf, and what keeps an instance off production from sending mail: both before any pod that needs them. */
  private async applyConf(desired: Desired, objects = this.objects) {
    await this.cluster.apply(objects.odooConf(desired.conf));
    if (desired.production) await this.cluster.delete(this.refs.mail);
    else {
      await this.cluster.apply(objects.noMail());
      await this.cluster.apply(objects.mailGuard());
    }
    await this.hidePassword();
  }

  /** Odoo could print its database's password: its log goes to the run's. */
  private async hidePassword() {
    const secret = await this.cluster.get<V1Secret>(this.refs.password);
    const password = secret?.data?.password;
    if (password)
      this.hidden.push(Buffer.from(password, 'base64').toString('utf8'));
  }

  /** The Deployment's generation, to wait for. */
  private async startOdoo(
    desired: Desired,
    objects = this.objects,
    replicas = 1,
  ): Promise<{ generation: number; run: string }> {
    await this.cluster.apply(objects.odooService());
    const made = await this.cluster.apply(
      objects.odoo(desired, desired.conf, replicas),
    );
    return {
      generation: made.metadata?.generation ?? 0,
      run: objects.metadata().labels![RUN],
    };
  }

  /** Waits until Odoo's new pod answers, and the previous one is gone. */
  private async odooAnswers({
    generation,
    run,
  }: {
    generation: number;
    run: string;
  }) {
    const begun = Date.now();
    let runningSince: number | null = null;
    await poll(
      { pollMs: this.timing.pollMs, timeoutMs: Infinity },
      async () => {
        if (await this.rolledOut(this.refs.odoo, generation)) return true;
        const pod = (
          await this.cluster.pods(`${partOf(this.id, 'odoo')},${RUN}=${run}`)
        ).find(({ metadata }) => !metadata?.deletionTimestamp);
        const status = pod?.status?.containerStatuses?.[0];
        const restarts = status?.restartCount ?? 0;
        if (status?.state?.running || restarts) runningSince ??= Date.now();
        const waited = Date.now() - (runningSince ?? begun);
        const late =
          !status?.ready &&
          waited > (runningSince ? this.timing.odooMs : this.timing.startMs);
        // Twice in a row it ended by itself: it won't start.
        if (runningSince && (late || restarts >= 2))
          throw new CheckFailed(
            [
              late
                ? `Odoo did not answer within ${this.timing.odooMs / 60_000} minutes`
                : `Odoo ends as soon as it starts${why(pod)}`,
              ...(await this.lastLines(pod!)),
            ].join('\n'),
          );
        checkImage(this.cluster, pod);
        if (!pod && waited > this.timing.startMs / 10) await this.refused(run);
        if (late)
          throw new CheckFailed(
            `Odoo's pod didn't start within ${this.timing.startMs / 60_000} minutes${await whyWaiting(this.cluster, pod)}`,
          );
        return null;
      },
    );
    this.print('ok: [cluster] => Odoo answers');
  }

  /** Throws when Kubernetes refuses to make Odoo's pod, with its reason. */
  private async refused(run: string) {
    const sets = await this.cluster.get<V1Deployment>(this.refs.odoo);
    const failure = sets?.status?.conditions?.find(
      ({ type, status }) => type === 'ReplicaFailure' && status === 'True',
    );
    if (failure)
      throw new CheckFailed(
        `Kubernetes refuses Odoo's pod for run ${run}: ${tail(failure.message ?? '')}`,
      );
  }

  private async lastLines(pod: V1Pod): Promise<string[]> {
    const name = pod.metadata!.name!;
    const read = (previous: boolean) =>
      this.cluster
        .logs(name, { container: 'odoo', lines: LAST_LINES, previous })
        .catch(() => '');
    const restarted = !!pod.status?.containerStatuses?.[0]?.restartCount;
    const text = (restarted && (await read(true))) || (await read(false));
    const safe = this.safe(text).trimEnd();
    return safe ? safe.split('\n').map((l) => l.slice(0, MAX_LINE)) : [];
  }

  private async rolledOut(ref: ObjectRef, generation: number) {
    const deployment = await this.cluster.get<V1Deployment>(ref);
    const { spec, status } = deployment ?? {};
    return (
      (status?.observedGeneration ?? 0) >= generation &&
      status?.updatedReplicas === spec?.replicas &&
      status?.readyReplicas === spec?.replicas &&
      status?.replicas === spec?.replicas
    );
  }

  /**
   * Brings every domain to the instance, or to its stopped page, and says
   * what each one's certificate is. The Ingress asks for the missing ones in
   * every run; `wait` is for the runs that then wait for them, within a limit:
   * for those this run was the first to ask for (`new`), or for every missing
   * one, asking again for those that failed (`all`). A certificate that isn't
   * there in the end never fails the run: InstanceDomains.noticeIssued
   * applies one that comes later.
   */
  private async serve(
    desired: Desired,
    { stopped = false, wait }: { stopped?: boolean; wait?: 'new' | 'all' } = {},
  ): Promise<DomainResult[]> {
    const names = desired.domains.map(({ name }) => name);
    let held = await this.certificates();
    const asked = new Set(held?.keys());
    const recorded = await this.recordedCertificates();
    const has = (name: string) =>
      served(this.of(held, name), recorded.has(name));

    if (held && wait === 'all') {
      const failed = names.filter(
        (name) => !has(name) && this.of(held, name)?.failure,
      );
      if (failed.length) await this.takeBack(names, failed);
      held = await this.certificates();
    }
    if (!stopped)
      this.step(
        `Serve ${desired.hostname}${names.length > 1 ? ` and ${names.length - 1} more` : ''}`,
      );
    let secure = names.filter(has);
    await this.applySite(desired, stopped, secure, held !== null);

    const awaited = names.filter(
      (name) =>
        !has(name) &&
        (wait === 'all' ||
          (wait === 'new' && !asked.has(tlsNameOf(this.id, name)))),
    );
    if (held && awaited.length) {
      this.step(
        `Wait for ${awaited.length === 1 ? 'the certificate' : `${awaited.length} certificates`}`,
      );
      await poll(
        { pollMs: this.timing.pollMs, timeoutMs: this.timing.certificateMs },
        async () => {
          held = await this.certificates();
          return awaited.every(
            (name) => has(name) || this.of(held, name)?.failure,
          )
            ? true
            : null;
        },
      );
      const later = names.filter(has);
      if (later.join() !== secure.join()) {
        secure = later;
        this.step('Serve over HTTPS');
        await this.applySite(desired, stopped, secure, true);
      }
    }
    await this.forgetCertificates(names, held !== null);

    const pending =
      held && secure.length < names.length
        ? await pendingReasons(this.cluster)
        : new Map<string, string>();
    return names.map((name) => {
      if (!held)
        return { name, certificate: 'none', expires_at: null, error: null };
      const { expiresAt, failure } = this.of(held, name) ?? {};
      const issued = secure.includes(name);
      const why = issued
        ? failure
        : (failure ??
          pending.get(name) ??
          "cert-manager doesn't have it yet, and gives no reason");
      const error = why ? this.safe(why) : null;
      this.line(
        issued
          ? `ok: [cluster] => ${name} has a certificate until ${expiresAt?.toISOString().slice(0, 10)}${error ? `, but its renewal failed: ${error}` : ''}`
          : `[WARNING]: ${name} has no certificate, so it is served over HTTP: ${error}`,
      );
      return {
        name,
        certificate: issued ? 'issued' : 'failed',
        expires_at: (issued && expiresAt?.toISOString()) || null,
        error,
      };
    });
  }

  /** The instance's certificates, by name; null when its domains get none: no issuer, or no cert-manager. */
  private async certificates() {
    return issuesCertificates(this.cluster.config)
      ? certificatesIn(this.cluster, labelsOf(this.id))
      : null;
  }

  private of = (held: Map<string, Certificate> | null, name: string) =>
    held?.get(tlsNameOf(this.id, name));

  /** The domains Zillsh has recorded as having a certificate. */
  private async recordedCertificates(): Promise<Set<string>> {
    const domains = await domainsOf(this.dataSource.manager, this.id);
    return new Set(
      domains.filter((d) => d.certificate === 'issued').map((d) => d.name),
    );
  }

  /** The site and the Ingress as they should be. */
  private site(desired: Desired, stopped: boolean, secure: string[]) {
    const main = `${secure.includes(desired.hostname) ? 'https' : 'http'}://${desired.hostname}`;
    return this.objects.site(
      desired.domains.map(({ name, redirect }) => ({
        name,
        https: secure.includes(name),
        redirectTo: redirect ? main : null,
      })),
      { prefork: desired.conf.prefork, stopped },
    );
  }

  /**
   * Takes the certificates that failed out of the Ingress until cert-manager
   * has forgotten them. Put back, each is tried at once: cert-manager itself
   * waits an hour after a failure, and longer after the next.
   */
  private async takeBack(names: string[], failed: string[]) {
    this.step('Ask again for what failed');
    await this.cluster.apply(
      this.objects.ingress(
        names,
        names.filter((name) => !failed.includes(name)),
      ),
    );
    if (
      !(await this.certificatesGone(names.filter((n) => !failed.includes(n))))
    )
      this.print(
        '[WARNING]: cert-manager still has the failed certificates: is it running?',
      );
  }

  /** Waits until cert-manager has no certificate of the instance but these domains'. */
  private async certificatesGone(keep: string[]): Promise<boolean> {
    const kept = new Set(keep.map((name) => tlsNameOf(this.id, name)));
    return !!(await poll(
      { pollMs: this.timing.pollMs, timeoutMs: this.timing.certificateMs },
      async () => {
        const held = await certificatesIn(this.cluster, labelsOf(this.id));
        return [...(held?.keys() ?? [])].every((name) => kept.has(name))
          ? true
          : null;
      },
    ));
  }

  /**
   * Deletes the Secrets, and with them the private keys, of domains the
   * instance no longer has. Only once cert-manager has forgotten the
   * certificate, or it would make the Secret again; the next run tries again.
   */
  private async forgetCertificates(keep: string[], wait: boolean) {
    // Without an issuer, cert-manager leaves the certificates it has as they are.
    if (wait) await this.certificatesGone(keep);
    const kept = new Set(keep.map((name) => tlsNameOf(this.id, name)));
    const held = await certificatesIn(this.cluster, labelsOf(this.id));
    for (const name of await tlsSecretsOf(this.cluster, this.id)) {
      if (kept.has(name)) continue;
      if (held?.has(name))
        this.print(
          `[WARNING]: cert-manager still has the certificate ${name} of a removed domain, so its Secret stays. The next run deletes it`,
        );
      else
        await this.cluster.delete({ apiVersion: 'v1', kind: 'Secret', name });
    }
  }

  /** Applies the site and the Ingress, and waits for Nginx's new pods. */
  private async applySite(
    desired: Desired,
    stopped: boolean,
    secure: string[],
    https: boolean,
  ) {
    const names = desired.domains.map(({ name }) => name);
    const { objects, configMap } = this.site(desired, stopped, secure);
    let generation = 0;
    for (const object of objects) {
      const made = await this.cluster.apply(object);
      if (made.kind === 'Deployment')
        generation = made.metadata?.generation ?? 0;
    }
    await this.cluster.apply(this.objects.ingress(names, https ? names : []));
    const ready = await poll(
      { pollMs: this.timing.pollMs, timeoutMs: this.timing.startMs },
      async () => {
        if (await this.rolledOut(this.refs.nginx, generation)) return true;
        for (const pod of await this.cluster.pods(partOf(this.id, 'nginx')))
          checkImage(this.cluster, pod);
        return null;
      },
    );
    if (!ready) {
      const pod = (await this.cluster.pods(partOf(this.id, 'nginx'))).find(
        ({ status }) => !status?.containerStatuses?.[0]?.ready,
      );
      throw new CheckFailed(
        `The instance's Nginx didn't start within ${this.timing.startMs / 60_000} minutes${await whyWaiting(this.cluster, pod)}`,
      );
    }
    for (const ref of await this.made(['ConfigMap'], partOf(this.id, 'nginx')))
      if (ref.name !== configMap) await this.cluster.delete(ref);
    this.print(
      `ok: [cluster] => ${desired.hostname} answers with ${stopped ? "Zillsh's page" : 'Odoo'}`,
    );
  }

  /** Deletes the odoo.conf of the runs before this one. */
  private async forget() {
    const label = `${partOf(this.id, 'odoo')},${RUN}!=${this.runId}`;
    for (const ref of await this.made(['Secret'], label))
      await this.cluster.delete(ref);
  }

  private reported(desired: Desired, domains: DomainResult[]) {
    return {
      odoo_conf_managed: desired.conf.managed,
      login_ready: false, // M33
      domains,
    };
  }
}

/** The main domain's, over HTTPS once it has its certificate. */
const urlOf = ({ hostname }: Desired, domains: DomainResult[]) =>
  `${domains.some((d) => d.name === hostname && d.certificate === 'issued') ? 'https' : 'http'}://${hostname}`;

/** A script's result: an object, or nothing the run can go on with. */
function parsed(result: string | null | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(result ?? '', (_key, item: unknown) =>
      // Postgres takes no NUL, and a repository's files may hold one.
      typeof item === 'string' ? item.replaceAll('\0', '') : item,
    );
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    // Said below: the parser's words quote the result.
  }
  throw new CheckFailed('A step ended without its result: try again');
}

const keyLines = (key: string) =>
  key.split('\n').filter((line) => line && !line.startsWith('-----'));

/** The values of odoo.conf's own lines that look like secrets. */
export const confSecrets = (text: string) =>
  linesOf(text).flatMap((line) => {
    const [key, ...value] = line.split('=');
    const secret = value.join('=').trim();
    return /pass|secret|token|key/i.test(key) && secret.length > 3
      ? [secret]
      : [];
  });

const secretsIn = (vars: Partial<Vars>) => [
  ...(vars.zill_admin_password ? [vars.zill_admin_password] : []),
  ...confSecrets(vars.zill_odoo_conf ?? ''),
  ...(vars.zill_repositories ?? []).flatMap(({ deploy_key }) =>
    keyLines(deploy_key),
  ),
];

const why = (pod: V1Pod | undefined) => {
  const ended = pod?.status?.containerStatuses?.[0]?.lastState?.terminated;
  return ended?.reason === 'OOMKilled' ? ': it ran out of memory' : '';
};
