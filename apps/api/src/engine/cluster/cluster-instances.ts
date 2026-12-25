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
import { databaseOf, domainProblem } from '../../modules/instances/rules.js';
import { linesOf } from '../../modules/instances/settings-files.js';
import {
  appliedVersions,
  runTexts,
} from '../../modules/instances/settings-store.js';
import { LoginKeys } from '../../modules/login-links/login-keys.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { issuesCertificates } from '../../modules/servers/not-a-cluster.js';
import {
  chosenKeys,
  type SubmoduleKeyVars,
} from '../../modules/submodule-keys/chosen-keys.js';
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
import {
  type Mail,
  type OdooConf,
  odooConf,
  roleName,
} from './instance-files.js';
import {
  databaseRef,
  EXPORTS,
  INSTANCE,
  InstanceObjects,
  isDatabaseOf,
  KINDS,
  labelsOf,
  mailOf,
  newDatabaseName,
  partOf,
  type PodsOf,
  refs,
  RUN,
  tlsNameOf,
} from './instance-objects.js';
import { InstancePods } from './instance-pods.js';
import { CATCHER } from './mail-catcher.js';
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
    submodule_keys: SubmoduleKeyVars;
  })[];
  zill_database: 'create' | 'keep' | 'copy' | 'restore';
  zill_language: string;
  zill_country: string;
  zill_demo: boolean;
  zill_admin_password: string;
  zill_upgrade: 'none' | 'all' | string[];
  zill_mail_catcher: boolean;
  zill_login_public_key: string;
  zill_odoo_conf: string;
  zill_requirements: string;
  /** With `copy`: the instance it copies. */
  zill_copy_from?: string;
  /** With `restore`, and for the runs of a backup; so are the storage's own variables. */
  zill_backup_key: string;
  zill_backup_filestore: boolean;
  zill_s3_secret_key?: string;
  zill_sftp_password?: string;
  zill_sftp_key?: string;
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
  (SELECT b.instance_id FROM backups b WHERE b.run_id = r.id LIMIT 1),
  (SELECT t.instance_id FROM restores t WHERE t.run_id = r.id LIMIT 1),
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
  /**
   * Instances being put right after an interrupted run, and the cluster while
   * what an interrupted zip left is deleted: their next runs wait.
   */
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
    const reached = (error: unknown): never => {
      if (error instanceof ClusterError && error.code === null)
        throw new ClusterUnreachable(error.message);
      throw error;
    };
    if (playbook === 'backup_export') {
      const cluster = this.client.connect();
      await clearJobs(cluster, this.timing, EXPORTS).catch(reached);
      return this.export(cluster, runId, vars as unknown as Vars, line);
    }
    // A run is one instance's, by Zillsh's own records: its variables must
    // name the same one.
    const [recorded] = (await this.dataSource.query(
      `SELECT ${INSTANCE_OF_RUN} AS instance_id FROM runs r WHERE r.id = $1`,
      [runId],
    )) as { instance_id: string | null }[];
    if (
      !recorded?.instance_id ||
      recorded.instance_id !== vars.zill_instance_id
    )
      throw new CheckFailed(
        `Run ${runId} isn't a run of this instance: nothing was changed`,
      );
    const carry = await this.carrier(
      vars as unknown as Vars,
      runId,
      line,
    ).catch(reached);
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
      case 'instance_backup':
        return carry.backUp();
      case 'instance_restore':
        return carry.restore();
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

  /** As backup_export: a step of no instance, which reads and writes only the storage. */
  private async export(
    cluster: ClusterConnection,
    runId: string,
    vars: Vars,
    print: (line: string) => void,
  ) {
    const { job, reads } = new InstanceObjects(
      cluster.config,
      '',
      runId,
    ).exportJob(
      { key: vars.zill_backup_key },
      storageOf(vars),
      Math.ceil(this.engine.playbookTimeoutMs / 1000),
    );
    const hidden = secretsIn(vars);
    const { export: result } = await followed(cluster, job, reads, {
      timing: this.timing,
      timeoutMs: this.engine.playbookTimeoutMs,
      safe: (text) => masked(text, hidden),
      print,
      labels: EXPORTS,
    });
    return parsed(result);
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
      new InstancePods(this.client),
      // Before the chart of M33 there is none, and mail stays blocked.
      (await cluster.get({
        apiVersion: 'v1',
        kind: 'Service',
        name: CATCHER.name,
      })) !== null,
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
      `SELECT r.id, r.playbook, r.server_id, ${INSTANCE_OF_RUN} AS instance_id
       FROM runs r JOIN servers s ON s.id = r.server_id AND s.kind = 'cluster'
       WHERE r.id = ANY($1)`,
      [runIds],
    )) as Interrupted[];
    // A removal and its final backup are two runs of one instance.
    const found = new Map<string, Interrupted[]>();
    for (const row of rows) {
      const key =
        row.instance_id ??
        (row.playbook === 'backup_export' ? row.server_id : null);
      if (key) found.set(key, [...(found.get(key) ?? []), row]);
    }
    for (const key of found.keys()) this.recovering.add(key);
    await Promise.all(
      [...found].map(async ([key, runs]) => {
        const ids = runs.map(({ id }) => id).join(', ');
        const what = runs[0].instance_id
          ? `Instance ${key}`
          : `The zip of a backup`;
        try {
          await this.recoverOne(runs);
          this.logger.log(
            `${what}: deleted what run ${ids} left in the cluster`,
          );
        } catch (error) {
          this.logger.error(
            `${what} could not be put right after run ${ids} was interrupted: ${(error as Error).message}`,
          );
        } finally {
          this.recovering.delete(key);
        }
      }),
    );
  }

  private async recoverOne(runs: Interrupted[]) {
    const id = runs[0].instance_id;
    for (let tries = 1; ; tries++) {
      try {
        if (!id)
          return await clearJobs(this.client.connect(), this.timing, EXPORTS);
        // A new id: pods the interrupted run started must not pass for these.
        const run = await this.carrier(
          { zill_instance_id: id } as Vars,
          randomUUID(),
          () => undefined,
        );
        if (runs.some(({ playbook }) => playbook === 'instance_remove')) return;
        for (const { id: interrupted, playbook } of runs) {
          const said = await run.putRight(interrupted, playbook);
          if (said)
            await this.dataSource.query(
              'UPDATE runs SET log = log || $2 WHERE id = $1',
              [interrupted, `${said}\n`],
            );
        }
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

/** A run that Zillsh's restart ended. */
interface Interrupted {
  id: string;
  playbook: string;
  server_id: string;
  instance_id: string | null;
}

/** What an instance should be in the cluster. */
interface Desired extends PodsOf {
  database: string;
  hostname: string;
  domains: Vars['zill_domains'];
  conf: OdooConf;
}

type Reads = Parameters<ClusterConnection['create']>[0][];

const masked = (text: string, hidden: string[]) => {
  let safe = text.replaceAll('\0', '');
  for (const secret of hidden) safe = safe.replaceAll(secret, MASK);
  return safe;
};

/** What is in the cluster of these kinds, with these labels. */
async function madeIn(
  cluster: ClusterConnection,
  kinds: readonly string[],
  labels: string,
): Promise<ObjectRef[]> {
  const lists = await Promise.all(
    KINDS.filter(([, kind]) => kinds.includes(kind)).map(
      async ([apiVersion, kind]) =>
        (await cluster.list(apiVersion, kind, labels)).map((item) => ({
          apiVersion,
          kind,
          name: item.metadata!.name!,
        })),
    ),
  );
  return lists.flat();
}

/** Waits until nothing is left; else what is, by name. */
async function goneFrom(
  timing: typeof TIMING,
  left: () => Promise<{ kind: string; name: string }[]>,
): Promise<string | null> {
  let names = '';
  const done = await poll(
    { pollMs: timing.pollMs, timeoutMs: timing.goneMs },
    async () => {
      const still = await left();
      names = still.map(({ kind, name }) => `${kind} ${name}`).join(', ');
      return still.length ? null : true;
    },
  );
  return done ? null : names;
}

async function podsGoneFrom(
  cluster: ClusterConnection,
  timing: typeof TIMING,
  labels: string,
) {
  const left = await goneFrom(timing, async () =>
    (await cluster.pods(labels)).map((pod) => ({
      kind: 'pod',
      name: pod.metadata!.name!,
    })),
  );
  if (left)
    throw new CheckFailed(
      `Still running after ${timing.goneMs / 60_000} minutes: ${left}. If its node is gone, remove the node from the cluster, then try again`,
    );
}

/** Deletes Jobs with these labels, and what they read. */
async function clearJobs(
  cluster: ClusterConnection,
  timing: typeof TIMING,
  labels: string,
): Promise<void> {
  for (const ref of await madeIn(
    cluster,
    ['Job', 'Secret', 'ConfigMap'],
    labels,
  ))
    await cluster.delete(ref);
  await podsGoneFrom(cluster, timing, labels);
}

/** Runs a Job with what it reads, and deletes both however it ends. */
async function followed(
  cluster: ClusterConnection,
  job: V1Job,
  reads: Reads,
  {
    timing,
    timeoutMs,
    safe,
    print,
    labels,
  }: {
    timing: typeof TIMING;
    timeoutMs: number;
    safe: (text: string) => string;
    print: (line: string) => void;
    /** The Job's and its reads'. */
    labels: string;
  },
) {
  const name = job.metadata!.name!;
  try {
    return await followJob(
      cluster,
      job,
      (text) => print(safe(text).slice(0, MAX_LINE)),
      { pollMs: timing.pollMs, startMs: timing.startMs, timeoutMs },
      async (made) => {
        const owner = {
          apiVersion: 'batch/v1',
          kind: 'Job',
          name,
          uid: made.metadata!.uid!,
        };
        // Kubernetes deletes them with the Job, should Zillsh be gone by then.
        for (const read of reads)
          await cluster.create({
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
    if (error instanceof Error) error.message = safe(error.message);
    throw error;
  } finally {
    await clearJobs(cluster, timing, labels).catch((error: Error) =>
      print(
        `[WARNING]: ${name} may still be in the cluster (${error.message}). The next run deletes it`,
      ),
    );
  }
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
    private readonly pods: InstancePods,
    /** The cluster has the mail catcher. */
    private readonly catcher: boolean,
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
   * With a copy's or a backup's data it is undone (`switchTo`).
   */
  async deploy(): Promise<Record<string, unknown>> {
    const { vars } = this;
    const how = vars.zill_database;
    if (how === 'keep') await this.hasDatabase('nothing was changed');
    await this.prepare();
    if (how !== 'copy' && how !== 'restore')
      return this.update(databaseOf(this.instance));
    const source = how === 'copy' ? await this.source() : null;
    return this.beside(async (database) => {
      if (source)
        await this.dataStep(
          'copy',
          {
            source: databaseOf(source),
            database,
            odoo_version: this.instance.odooVersion,
          },
          { source: source.id },
        );
      else await this.unpack(database);
      return this.update(database, true);
    });
  }

  /** The rest of a deploy, on this database: `filled`, beside the one in use, or the instance's own. */
  private async update(
    database: string,
    filled = false,
  ): Promise<Record<string, unknown>> {
    const { vars } = this;
    const create = vars.zill_database === 'create';
    const { state, fetched } = await this.build(
      vars.zill_repositories,
      vars.zill_odoo_version,
      // Odoo's commit is the first build's for good, as a server keeps its checkout's.
      this.instance.cluster?.odooCommit ?? '',
    );
    const desired = this.desired(vars, state, database);
    if (!filled) {
      await this.stopOdoo();
      if (create) await this.newDatabase(database);
      await this.record(state);
    }
    await this.applyConf(desired);
    const upgrade = vars.zill_upgrade ?? 'none';
    const neutralize = filled && desired.mail !== 'sent';
    let result: Record<string, unknown> = {};
    if (create || neutralize || upgrade !== 'none')
      result = await this.fillDatabase(desired, {
        ...(create && {
          create: {
            language: vars.zill_language,
            country: vars.zill_country,
            demo: vars.zill_demo,
          },
        }),
        ...(neutralize && neutralized(desired)),
        upgrade,
      });

    if (filled) await this.switchTo(desired, state);
    else {
      this.step('Start Odoo');
      await this.odooAnswers(await this.startOdoo(desired));
    }
    await this.tidy(desired);
    const domains = await this.serve(desired, { wait: 'new' });
    const asked = Array.isArray(upgrade) ? upgrade : [];
    return {
      repositories: fetched.repositories,
      duplicates: fetched.duplicates,
      database: {
        create: 'created',
        keep: 'kept',
        copy: 'copied',
        restore: 'restored',
      }[vars.zill_database],
      // From a pod that ran the instance's code: only what was asked can be skipped.
      skipped_upgrades: Array.isArray(result.skipped_upgrades)
        ? asked.filter((module) =>
            (result.skipped_upgrades as unknown[]).includes(module),
          )
        : [],
      url: urlOf(desired, domains),
      ...this.reported(desired, domains),
    };
  }

  /** As instance_backup: Odoo keeps running, and its volume is only read. */
  async backUp(): Promise<Record<string, unknown>> {
    const { vars } = this;
    await this.hasDatabase('there is nothing to back up');
    const filestore = vars.zill_backup_filestore;
    const result = await this.dataStep(
      'backup',
      {
        database: databaseOf(this.instance),
        key: vars.zill_backup_key,
        filestore,
      },
      { storage: storageOf(vars) },
    );
    const size = (value: unknown) => Number.isSafeInteger(value) && +value! > 0;
    // Recorded as a good backup only with the sizes of files that are there.
    if (
      !size(result.database_bytes) ||
      (filestore && !size(result.filestore_bytes))
    )
      throw new CheckFailed(
        'The backup ended without the sizes of its files, so it may not be whole: back up again',
      );
    return result;
  }

  /**
   * As instance_restore, beside the data in use: Odoo stops only once the
   * backup is unpacked. Off production the data are neutralized first. A
   * stopped instance stays stopped, and keeps its previous data until Odoo
   * has answered on these.
   */
  async restore(): Promise<Record<string, unknown>> {
    const { instance } = this;
    await this.hasDatabase('nothing was changed');
    const previous = databaseOf(instance);
    return this.beside(async (database) => {
      await this.unpack(database, previous);
      const desired = await this.recorded(database);
      await this.applyConf(desired);
      if (desired.mail !== 'sent')
        await this.fillDatabase(desired, {
          ...neutralized(desired),
          upgrade: 'none',
        });
      if (instance.status !== 'stopped') {
        await this.switchTo(desired, instance.cluster!);
        await this.tidy(desired);
        return {};
      }
      await this.record(instance.cluster!, desired);
      await this.forget();
      this.print(
        `ok: [cluster] => ${instance.name} is stopped, so it stays stopped. Start it to run Odoo on the restored backup. Its previous data stay in the database ${previous} until Odoo has answered on the restored ones`,
      );
      return {};
    });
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
      const previous = await this.recorded(undefined, before && mailOf(before));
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
      throw failedWith(
        error as Error,
        'settings',
        back
          ? 'The previous settings were restored and Odoo answers again'
          : "Odoo doesn't answer with the previous settings either, which were restored",
      );
    }
    if (state !== current) await this.record(state);
    await this.tidy(desired);
    const domains = await this.serve(desired);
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
    await this.tidy(desired);
    return {};
  }

  /**
   * As instance_remove: everything with the instance's label, in an order
   * that Kubernetes and Postgres accept. Safe to run again.
   */
  async remove(): Promise<Record<string, unknown>> {
    if (this.vars.zill_keep_database || this.vars.zill_keep_filestore)
      throw new CheckFailed(
        "Zillsh can't keep the database or the files of an instance in a cluster, so nothing was removed. Take a final backup instead",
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
   * settings that were applied. One that has no database yet stays off. The
   * database the record names is the instance's: any other goes, once Odoo
   * has answered on that one. Returns what the run's log should say, if anything.
   */
  async putRight(
    interrupted: string,
    playbook: string,
  ): Promise<string | null> {
    const { instance } = this;
    const own = newDatabaseName(this.id, interrupted);
    if (!instance.cluster || !instance.currentUpdateId) {
      // Odoo never ran on what this run began to fill.
      const begun = (await this.databases()).includes(own);
      if (!begun || databaseOf(instance) === own) return null;
      await this.drop([own]);
      return 'After the restart: what this run had begun to fill was deleted.';
    }
    const desired = await this.recorded();
    const stopped = instance.status === 'stopped';
    const live = await this.cluster.get<V1Deployment>(this.refs.odoo);
    const untouched =
      live?.spec?.replicas === (stopped ? 0 : 1) &&
      live.spec.template.metadata?.labels?.[RUN] !== interrupted &&
      // Production was switched off, and its pod still sends.
      (desired.mail === 'sent' || mailOf(live) !== 'sent');
    let started = {
      generation: live?.metadata?.generation ?? 0,
      run: live?.spec?.template.metadata?.labels?.[RUN] ?? '',
    };
    if (untouched) await this.holdMail();
    else {
      await this.applyConf(desired);
      started = await this.startOdoo(desired, this.objects, stopped ? 0 : 1);
    }
    let held = await this.certificates();
    const recorded = await this.recordedCertificates();
    const names = desired.domains.map(({ name }) => name);
    const has = (name: string) =>
      served(this.of(held, name), recorded.has(name));
    await this.cluster.apply(this.objects.ingress(names, held ? names : []));
    // The run may have left one out of the Ingress. Its Secret is still there, so
    // it is back in a moment. Nothing else would put its domain back on HTTPS:
    // noticeIssued looks only for those not recorded as issued.
    if (held)
      await poll(
        { pollMs: this.timing.pollMs, timeoutMs: this.timing.certificateMs },
        async () => {
          held = await this.certificates();
          return names.every((name) => !recorded.has(name) || has(name))
            ? true
            : null;
        },
      );
    const secure = names.filter(has);
    for (const object of this.site(desired, stopped, secure).objects)
      await this.cluster.apply(object);

    const others = await this.others();
    const switched = desired.database === own;
    const said =
      playbook === 'instance_restore' || switched || others.includes(own)
        ? `After the restart: ${instance.name} ${switched ? 'has the new data' : 'has its data from before this run'}.`
        : null;
    if (stopped) {
      // Odoo is off, and never ran on what this run began to fill.
      if (!switched && others.includes(own)) await this.drop([own]);
      return said;
    }
    if (others.length) {
      try {
        await this.odooAnswers(started);
      } catch (error) {
        if (!(error instanceof CheckFailed)) throw error;
        return `${said ?? 'After the restart:'} Odoo doesn't answer yet, so the data in ${others.join(' and ')} stay too, until it does.`;
      }
      await this.drop(others);
    }
    if (untouched || others.length) await this.forget();
    return said;
  }

  // --- their steps -----------------------------------------------------------

  private step(name: string) {
    this.print('');
    this.print(`TASK [${name}] ***`);
  }

  /** A line of a pod's output, or of ours, as the run's log may have it. */
  private line = (text: string) =>
    this.print(this.safe(text).slice(0, MAX_LINE));

  private safe = (text: string) => masked(text, this.hidden);

  /** Deletes what other runs of the instance left: their Jobs and what those read. */
  clear = () => clearJobs(this.cluster, this.timing, partOf(this.id, 'job'));

  /** What the instance has in the cluster, of these kinds. */
  private made = (kinds: readonly string[], labels = labelsOf(this.id)) =>
    madeIn(this.cluster, kinds, labels);

  private gone = (left: () => Promise<{ kind: string; name: string }[]>) =>
    goneFrom(this.timing, left);

  private podsGone = (labels: string) =>
    podsGoneFrom(this.cluster, this.timing, labels);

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
      repositories.flatMap(({ id, deploy_key, submodule_keys }) => [
        ...(deploy_key ? [[id, deploy_key]] : []),
        // runtime-image.md, fetch.
        ...(submodule_keys.length
          ? [[`${id}.submodules`, JSON.stringify(submodule_keys)]]
          : []),
      ]),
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

  /** The repositories of the running release, with the deploy keys and submodule keys they have today. */
  private async withKeys(
    repositories: ClusterState['repositories'],
  ): Promise<Vars['zill_repositories']> {
    const rows = await this.dataSource.manager.findBy(Repository, {
      instanceId: this.id,
    });
    const submoduleKeys = await chosenKeys(
      this.dataSource.manager,
      this.secrets,
      this.instance.teamId,
      rows,
    );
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
      const submodule_keys = submoduleKeys.get(repository.id) ?? [];
      this.hidden.push(
        ...repositoryKeyLines({ deploy_key: key, submodule_keys }),
      );
      return { ...repository, deploy_key: key, submodule_keys };
    });
  }

  private get jobSeconds() {
    return Math.ceil(this.engine.playbookTimeoutMs / 1000);
  }

  private follow = (job: V1Job, reads: Reads) =>
    followed(this.cluster, job, reads, {
      timing: this.timing,
      timeoutMs: this.engine.playbookTimeoutMs,
      safe: this.safe,
      print: this.print,
      labels: partOf(this.id, 'job'),
    });

  /** A step of Zillsh's own on the instance's data, and its result. */
  private async dataStep(
    step: Parameters<InstanceObjects['dataJob']>[0],
    input: object,
    options: Parameters<InstanceObjects['dataJob']>[2] = {},
  ) {
    const { job, reads } = this.objects.dataJob(
      step,
      input,
      options,
      this.jobSeconds,
    );
    return parsed((await this.follow(job, reads))[step]);
  }

  /** Throws when the instance, once deployed, has no database in the cluster. */
  private async hasDatabase(so: string) {
    const { instance } = this;
    if (!instance.cluster)
      throw new CheckFailed(
        `${instance.name} was never deployed in the cluster: update it first`,
      );
    if (!(await this.cluster.get(databaseRef(databaseOf(instance)))))
      throw new CheckFailed(
        `The database of ${instance.name} is gone from the cluster, so ${so}. Remove the instance and create a new one`,
      );
  }

  /** The instance to copy, as it is recorded now: its own runs wait for this one. */
  private async source(): Promise<Instance> {
    const source = await this.dataSource.manager.findOneBy(Instance, {
      id: this.vars.zill_copy_from,
      serverId: this.instance.serverId,
    });
    if (
      !source?.cluster ||
      !(await this.cluster.get(databaseRef(databaseOf(source))))
    )
      throw new CheckFailed(
        `${source?.name ?? 'The instance to copy'} has no database in the cluster, so there is nothing to copy and nothing was changed`,
      );
    await this.hidePassword(source.id);
    return source;
  }

  /** The run's backup, into this database. `keep`: whose filestore a database-only one gets. */
  private unpack(database: string, keep?: string) {
    const { vars } = this;
    return this.dataStep(
      'restore',
      {
        database,
        key: vars.zill_backup_key,
        filestore: vars.zill_backup_filestore,
        odoo_version: this.instance.odooVersion,
        ...(keep && !vars.zill_backup_filestore && { keep_filestore: keep }),
      },
      { storage: storageOf(vars) },
    );
  }

  /**
   * Works on a new database beside the one in use. After a failure it goes
   * again with its filestore, unless the instance's record names it.
   */
  private async beside<T>(fill: (database: string) => Promise<T>): Promise<T> {
    const database = newDatabaseName(this.id, this.runId);
    try {
      await this.newDatabase(database);
      return await fill(database);
    } catch (error) {
      await (async () => {
        await this.holdMail();
        if ((await this.databases()).includes(database))
          await this.drop([database]);
        await this.forget();
      })().catch((failure: Error) => this.keepsFor(failure, [database]));
      throw error;
    }
  }

  private keepsFor(error: Error, databases: string[]) {
    this.line(
      `[WARNING]: ${databases.join(' and ')} may still be in the cluster (${error.message}). The next run that starts Odoo deletes what is left`,
    );
  }

  /** The databases the instance has in the cluster, by name. */
  private async databases(): Promise<string[]> {
    const { apiVersion, kind } = databaseRef('');
    const list = await this.cluster.list(apiVersion, kind, labelsOf(this.id));
    return list.map(({ spec }) => String(spec?.name));
  }

  /** All of them but the one its record names. */
  private others = async () =>
    (await this.databases()).filter(
      (name) => name !== databaseOf(this.instance),
    );

  /**
   * Deletes databases of the instance with their filestores. Never one that
   * any instance's record names, read anew, nor one whose name isn't of this
   * instance. The filestore goes first: while the database's object is there,
   * what is left is found again, so this is safe to repeat.
   */
  private async drop(databases: string[]) {
    const recorded = (await this.dataSource.query(
      `SELECT coalesce(database_name, 'zill_' || id) AS name FROM instances`,
    )) as { name: string }[];
    const used = new Set(recorded.map(({ name }) => name));
    const [unused, kept] = [true, false].map((unused) =>
      databases.filter(
        (name) => (isDatabaseOf(this.id, name) && !used.has(name)) === unused,
      ),
    );
    for (const name of kept)
      this.line(
        `[WARNING]: the database ${name} stays: an instance uses it, or it isn't one Zillsh made for this instance`,
      );
    if (!unused.length) return;
    await this.dataStep('delete-filestores', { databases: unused });
    this.step(`Delete the unused ${unused.join(' and ')}`);
    for (const name of unused) await this.cluster.delete(databaseRef(name));
    const left = await this.gone(async () =>
      (await this.databases())
        .filter((name) => unused.includes(name))
        .map((name) => ({ kind: 'Database', name })),
    );
    if (left)
      throw new CheckFailed(
        `Still in the cluster after ${this.timing.goneMs / 60_000} minutes: ${left}`,
      );
  }

  /**
   * Once Odoo has answered with `on`: what it now does is recorded, whatever
   * run this is, and what else the instance has goes.
   */
  private async tidy(on: Desired) {
    await this.dataSource.query(
      'UPDATE instances SET managed_conf = $2, login_ready = true WHERE id = $1',
      [this.id, on.conf.managed],
    );
    await this.forget();
    if (on.mail !== 'blocked') await this.cluster.delete(this.refs.mailGuard);
    if (on.mail === 'caught') await this.catchMail();
    const others = await this.others();
    if (others.length)
      await this.drop(others).catch((error: Error) =>
        this.keepsFor(error, others),
      );
  }

  /**
   * Data neutralized before there was a catcher still name the mail server at
   * `invalid` that Odoo's neutralize adds, and Odoo would use it. As the
   * image's `database` does with `mail_catcher`. Never fails the run: mail
   * then stays in, and the next run tries again.
   */
  private async catchMail() {
    const { exitCode, stderr } = await this.pods
      .run(this.instance, [
        'psql',
        '-Xqc',
        "DELETE FROM ir_mail_server WHERE name = 'neutralization - disable emails' AND smtp_host = 'invalid'",
      ])
      .catch((error: Error) => ({ exitCode: null, stderr: error.message }));
    if (exitCode !== 0)
      this.line(
        `[WARNING]: the mail server that neutralizing adds may still be in the database, and then no mail is caught (${tail(stderr)}). The next restart tries again`,
      );
  }

  /**
   * Odoo stops on the data it runs on and starts on `desired`'s, which are
   * complete. The record changes in between, in one statement: at every
   * moment it names one whole set of data. If Odoo doesn't answer on the new
   * ones, everything goes back, release included. `tidy` then deletes the
   * previous ones, or `beside` the new.
   */
  private async switchTo(desired: Desired, state: ClusterState) {
    const { instance } = this;
    // Without a success yet, there is nothing to go back to.
    const before =
      instance.cluster && instance.currentUpdateId
        ? { state: instance.cluster, desired: await this.recorded() }
        : null;
    const live = await this.cluster.get<V1Deployment>(this.refs.odoo);
    const beforeRun = live?.spec?.template.metadata?.labels?.[RUN];
    try {
      await this.stopOdoo();
      await this.record(state, desired);
      this.step('Start Odoo');
      await this.odooAnswers(await this.startOdoo(desired));
    } catch (error) {
      if (!before) throw error;
      this.print((error as Error).message);
      this.step('Put the previous data back');
      const objects = this.objectsOf(beforeRun ?? randomUUID());
      const back = await (async () => {
        if (databaseOf(instance) !== before.desired.database)
          await this.stopOdoo();
        // Always: a record that failed may have been written all the same, and
        // `tidy` deletes what the record doesn't name.
        await this.record(before.state, before.desired);
        await this.applyConf(before.desired, objects);
        await this.odooAnswers(await this.startOdoo(before.desired, objects));
      })().then(
        () => 'The previous data were put back and Odoo answers again',
        (failure: Error) => {
          this.print(failure.message);
          return databaseOf(instance) === before.desired.database
            ? "The previous data were put back, but Odoo doesn't answer with them either"
            : `The previous data couldn't be put back: they stay in the database ${before.desired.database}`;
        },
      );
      throw failedWith(error as Error, 'data', back);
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
  private async newDatabase(database: string) {
    this.step('Create the database');
    const ref = databaseRef(database);
    await this.applied(this.refs.role);
    await this.cluster.delete(ref);
    const left = await this.gone(async () =>
      (await this.cluster.get(ref)) ? [ref] : [],
    );
    if (left)
      throw new CheckFailed(
        `The database of a creation that failed can't be deleted: ${left}`,
      );
    await this.cluster.create(this.objects.database(database));
    await this.applied(ref);
  }

  private async fillDatabase(
    desired: Desired,
    input: {
      create?: object;
      neutralize?: boolean;
      mail_catcher?: boolean;
      upgrade: Vars['zill_upgrade'];
    },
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
      | 'zill_hostname'
      | 'zill_domains'
      | 'zill_mail_catcher'
      | 'zill_odoo_conf'
      | 'zill_login_public_key'
    >,
    state: ClusterState,
    database = databaseOf(this.instance),
    was?: Mail | null,
  ): Desired {
    // They go into Nginx's configuration. Checked when they were added, too.
    for (const { name } of vars.zill_domains)
      if (domainProblem(name))
        throw new CheckFailed(`${JSON.stringify(name)} is not a domain`);
    const mail = !vars.zill_mail_catcher
      ? 'sent'
      : this.catcher && was !== 'blocked'
        ? 'caught'
        : 'blocked';
    return {
      id: this.id,
      database,
      hostname: vars.zill_hostname,
      domains: vars.zill_domains,
      mail,
      release: { name: state.release, arch: state.arch },
      conf: odooConf(this.id, {
        odooVersion: this.instance.odooVersion,
        databaseHost: `${this.cluster.config.postgres}-rw`,
        database,
        mail,
        loginKey: vars.zill_login_public_key,
        own: vars.zill_odoo_conf,
      }),
    };
  }

  /**
   * The instance as Zillsh records it: its release, its data, its applied
   * settings, its main domain. `was`: what became of its mail before, when it
   * goes back to that. Blocked stays so, and the pod with it.
   */
  private async recorded(
    database?: string,
    was?: Mail | null,
  ): Promise<Desired> {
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
        zill_login_public_key: await new LoginKeys(
          this.dataSource,
          this.secrets,
        ).publicKey(),
      },
      instance.cluster,
      database,
      was,
    );
  }

  /** Its release; with `on`, also the data it now has, with the lines of odoo.conf that name them. */
  private async record(state: ClusterState, on?: Desired) {
    if (!on)
      await this.dataSource.query(
        'UPDATE instances SET cluster = $2::jsonb WHERE id = $1',
        [this.id, JSON.stringify(state)],
      );
    else {
      const name = on.database === roleName(this.id) ? null : on.database;
      await this.dataSource.query(
        `UPDATE instances SET cluster = $2::jsonb, database_name = $3, managed_conf = $4
         WHERE id = $1`,
        [this.id, JSON.stringify(state), name, on.conf.managed],
      );
      this.instance.databaseName = name;
    }
    this.instance.cluster = state;
  }

  /** What keeps an instance off production from sending mail, and odoo.conf: both before any pod that needs them. */
  private async applyConf(desired: Desired, objects = this.objects) {
    if (desired.mail === 'sent') await this.cluster.delete(this.refs.mail);
    else await this.cluster.apply(objects.noMail());
    if (desired.mail === 'blocked') {
      await this.cluster.apply(objects.mailGuard());
      if (!this.catcher)
        this.print(
          `[WARNING]: this cluster has no mail catcher, so ${this.instance.name} can't send any mail. Upgrade Zillsh's Helm chart, then restart the instance`,
        );
    }
    await this.cluster.apply(objects.odooConf(desired.conf));
    await this.hidePassword();
  }

  /**
   * After a run that changed nothing: a pod whose mail stays in is behind the
   * network rule again, which a run that switches Production on takes away.
   */
  private async holdMail() {
    const live = await this.cluster.get<V1Deployment>(this.refs.odoo);
    if (live && mailOf(live) !== 'sent')
      await this.cluster.apply(this.objects.noMail());
  }

  /** Odoo could print its database's password: its log goes to the run's. */
  private async hidePassword(of = this.id) {
    const secret = await this.cluster.get<V1Secret>(refs(of).password);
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

  /** Deletes every odoo.conf but the one Odoo's Deployment names. */
  private async forget() {
    const live = await this.cluster.get<V1Deployment>(this.refs.odoo);
    const run = live?.spec?.template.metadata?.labels?.[RUN];
    const label = `${partOf(this.id, 'odoo')}${run ? `,${RUN}!=${run}` : ''}`;
    for (const ref of await this.made(['Secret'], label))
      await this.cluster.delete(ref);
  }

  private reported(desired: Desired, domains: DomainResult[]) {
    return {
      odoo_conf_managed: desired.conf.managed,
      // The run wrote the login lines, and Odoo answered with them.
      login_ready: true,
      domains,
    };
  }
}

/** What the image's `database` is told of data that aren't production's. */
const neutralized = ({ mail }: Desired) => ({
  neutralize: true,
  ...(mail === 'caught' && { mail_catcher: true }),
});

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

/** The variables of a backup storage, credentials included: what `storage.json` holds. */
const storageOf = (vars: Vars) =>
  Object.fromEntries(
    Object.entries(vars).filter(([name]) =>
      /^zill_(storage_kind|s3_|sftp_)/.test(name),
    ),
  );

/** A failure with new settings or data, and what became of the previous ones: a sentence each. */
const failedWith = (error: Error, what: 'settings' | 'data', then: string) => {
  const [first, ...rest] = error.message.split('\n');
  return new CheckFailed(
    [
      `With the new ${what}: ${first}. ${then}.${rest.length ? ` Its last log lines with the new ${what}:` : ''}`,
      ...rest,
    ].join('\n'),
  );
};

const keyLines = (key: string) =>
  key.split('\n').filter((line) => line && !line.startsWith('-----'));

const repositoryKeyLines = ({
  deploy_key,
  submodule_keys,
}: Pick<Vars['zill_repositories'][number], 'deploy_key' | 'submodule_keys'>) =>
  [deploy_key, ...submodule_keys.map((key) => key.deploy_key)].flatMap(
    keyLines,
  );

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
  ...(vars.zill_s3_secret_key ? [vars.zill_s3_secret_key] : []),
  ...(vars.zill_sftp_password ? [vars.zill_sftp_password] : []),
  ...keyLines(vars.zill_sftp_key ?? ''),
  ...confSecrets(vars.zill_odoo_conf ?? ''),
  ...(vars.zill_repositories ?? []).flatMap(repositoryKeyLines),
];

const why = (pod: V1Pod | undefined) => {
  const ended = pod?.status?.containerStatuses?.[0]?.lastState?.terminated;
  return ended?.reason === 'OOMKilled' ? ': it ran out of memory' : '';
};
