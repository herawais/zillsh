import type {
  KubernetesObject,
  V1Ingress,
  V1Job,
  V1Namespace,
  V1PersistentVolumeClaim,
  V1PodSpec,
} from '@kubernetes/client-node';
import {
  type ClusterConnection,
  ClusterError,
  type ClusterObject,
  type Plain,
} from './cluster-client.js';
import {
  CheckFailed,
  ImageProblem,
  MANAGED,
  restrictedPod,
  runJob,
  sleep,
  tail,
} from './pods.js';
import { RIGHTS } from './rights.js';

// The checks of "This cluster" (decision 0017, point 9): that it has what
// docs/kubernetes.md asks an operator for. Each is a step of the run's log,
// printed as Ansible prints a task, since the dashboard reads those. They run
// side by side and are printed in order. A failure stops none of the others,
// so one run names everything missing.

/** On every object a check makes, with its run's id: what an interrupted check left is found by it. */
const CHECK = 'zillsh/check';
/** What the checks make, and with it the pods of their Jobs. */
const MADE = [
  ['batch/v1', 'Job'],
  ['networking.k8s.io/v1', 'Ingress'],
  ['postgresql.cnpg.io/v1', 'DatabaseRole'],
  ['v1', 'PersistentVolumeClaim'],
] as const;

export const POSTGRES_VERSION = 18;
/** Longer than this for Postgres to notice a dead node, and its jobs and records stay locked meanwhile. */
const KEEPALIVE_MAX_S = 120;
/**
 * zillsh_login gives up on a taken lock after 10 seconds, and people wait for
 * it: with the other pod holding it for 100 ms at a time, seconds are slow.
 */
const SLOW_LOCK_MS = 2000;

export interface CheckTiming {
  pollMs: number;
  /** For a Job's pod to end, the download of the runtime image included. */
  jobMs: number;
  /** For CloudNativePG to make a role: it tries again 30 seconds after a failure. */
  roleMs: number;
  /** For a volume that its class fails to make, before that counts. */
  volumeMs: number;
  /** For the Ingress controller to give an address. */
  ingressMs: number;
  /** For what the checks made to be gone. */
  cleanMs: number;
}

export const TIMING: CheckTiming = {
  pollMs: 1000,
  jobMs: 10 * 60_000,
  roleMs: 2 * 60_000,
  volumeMs: 60_000,
  ingressMs: 60_000,
  cleanMs: 2 * 60_000,
};

export interface CheckResult {
  failed: string[];
  warnings: string[];
  /** For servers.facts. */
  facts: Record<string, unknown>;
}

/** A check that can't tell, because of a failure another one names. */
class Skipped extends Error {}

/** What one check found, printed under its header once it ends. */
class Step {
  readonly lines: string[] = [];
  readonly failed: string[] = [];
  readonly warnings: string[] = [];

  ok(message: string) {
    this.lines.push(`ok: [cluster] => ${message}`);
  }
  warn(message: string) {
    this.warnings.push(message);
    this.lines.push(`[WARNING]: ${message}`);
  }
  fail(message: string) {
    this.failed.push(message);
    this.lines.push(
      `fatal: [cluster]: FAILED! => ${JSON.stringify({ msg: message })}`,
    );
  }
}

const isReady = (postgres: ClusterObject) =>
  (
    postgres.status?.conditions as
      { type: string; status: string }[] | undefined
  )?.some(({ type, status }) => type === 'Ready' && status === 'True') === true;

/** Runs every check. `log` takes the run's log lines. Throws a ClusterError when the cluster can't be reached at all. */
export async function checkCluster(
  cluster: ClusterConnection,
  runId: string,
  log: (line: string) => void,
  timing: CheckTiming = TIMING,
): Promise<CheckResult> {
  const { config } = cluster;
  const facts: Record<string, unknown> = {};
  const failed: string[] = [];
  const warnings: string[] = [];
  const header = (name: string) => log(`\nTASK [${name}] ***`);
  const print = (step: Step) => {
    step.lines.forEach(log);
    failed.push(...step.failed);
    warnings.push(...step.warnings);
  };

  header('Reach Kubernetes');
  const kubernetes = await cluster.version();
  facts.kubernetes_version = kubernetes.replace(/^v/, '');
  log(`ok: [cluster] => Kubernetes ${kubernetes}`);

  // One check at a time (the engine sees to it), so any other's is a leftover.
  const leftovers = await made(cluster, CHECK).catch(() => []);
  if (leftovers.length) {
    header('Delete what an interrupted check left');
    const step = new Step();
    await clean(cluster, CHECK, step, timing);
    print(step);
  }

  const name = (part: string) => `zillsh-check-${runId.slice(0, 8)}-${part}`;
  const metadata = (part: string) => ({
    name: name(part),
    labels: { ...MANAGED, [CHECK]: runId },
  });
  const job = (part: string, spec: Plain<V1PodSpec>): V1Job => ({
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: metadata(part),
    spec: {
      backoffLimit: 0,
      // Whatever happens to Zillsh, its pod ends, and it goes.
      activeDeadlineSeconds: Math.ceil(timing.jobMs / 1000) + 300,
      ttlSecondsAfterFinished: 3600,
      template: {
        metadata: { labels: metadata(part).labels },
        spec: {
          ...spec,
          restartPolicy: 'Never',
          terminationGracePeriodSeconds: 5,
        },
      },
    },
  });
  const container = {
    name: 'check',
    image: config.runtimeImage,
    resources: {
      requests: { cpu: '50m', memory: '64Mi' },
      limits: { memory: '256Mi' },
    },
  };
  const wait = { pollMs: timing.pollMs, timeoutMs: timing.jobMs };

  // Read once, for the three checks that need it.
  const postgres = cluster.get({
    apiVersion: 'postgresql.cnpg.io/v1',
    kind: 'Cluster',
    name: config.postgres,
  });
  postgres.catch(() => undefined); // each check handles it
  /** Without CloudNativePG there is no such kind: one check says so, and the others leave it at that. */
  const orWithoutIt = (say: Error) =>
    postgres.catch((error: unknown) => {
      throw error instanceof ClusterError && error.unknownKind ? say : error;
    });

  const checks: [string, (step: Step) => Promise<void>][] = [
    [
      "Check Zillsh's rights",
      async (step) => {
        const missing: string[] = [];
        for (const { group, resource, verbs, only } of RIGHTS) {
          const [kind, subresource] = resource.split('/');
          const allowed = await Promise.all(
            verbs.map((verb) =>
              cluster.may({
                group,
                resource: kind,
                subresource,
                verb,
                name: only && config[only],
              }),
            ),
          );
          const refused = verbs.filter((_, i) => !allowed[i]);
          if (refused.length)
            missing.push(
              `${refused.join(', ')} ${resource}${group ? `.${group}` : ''}`,
            );
        }
        if (missing.length)
          step.fail(
            `Zillsh's account lacks rights in the namespace ${config.namespace}: ${missing.join('; ')}. Run helm upgrade with instances.enabled: true, which gives them`,
          );
        else step.ok(`Zillsh has its rights in ${config.namespace}`);
      },
    ],
    [
      'Check the namespace',
      async (step) => {
        const namespace = await cluster
          .get<V1Namespace>({
            apiVersion: 'v1',
            kind: 'Namespace',
            name: config.namespace,
          })
          .catch((error: unknown) => {
            // The Role allows it by name, and lives in it.
            if (error instanceof ClusterError && error.code === 403)
              return null;
            throw error;
          });
        if (!namespace)
          return step.fail(
            `There is no namespace ${config.namespace}, or Zillsh may not read it. Create it, then run helm upgrade`,
          );
        if (namespace.status?.phase === 'Terminating')
          return step.fail(
            `The namespace ${config.namespace} is being deleted`,
          );
        step.ok(`The namespace ${config.namespace} exists`);
        if (
          namespace.metadata?.labels?.['pod-security.kubernetes.io/enforce'] !==
          'restricted'
        )
          // Zillsh's own pods meet the standard. The label is what keeps a
          // pod that doesn't out of the namespace, whoever creates it.
          step.fail(
            `The namespace ${config.namespace} lacks the label pod-security.kubernetes.io/enforce=restricted, with which Kubernetes itself refuses a pod that could gain rights. Add it: kubectl label namespace ${config.namespace} pod-security.kubernetes.io/enforce=restricted`,
          );
      },
    ],
    [
      'Check the version of CloudNativePG',
      async (step) => {
        // Its own Deployment is in a namespace Zillsh can't read.
        const found = (await cluster.pods(`cnpg.io/cluster=${config.postgres}`))
          .map((pod) => pod.metadata?.annotations?.['cnpg.io/operatorVersion'])
          .find(Boolean);
        if (!found) {
          await orWithoutIt(
            new CheckFailed(
              "CloudNativePG isn't installed in this cluster: install it, then make the Postgres cluster, as Zillsh's Kubernetes guide says",
            ),
          );
          throw new Skipped(
            `the Postgres cluster ${config.postgres} has no pods, which name the version`,
          );
        }
        const problem = cloudnativepgProblem(found, kubernetes);
        if (problem) return step.fail(problem);
        facts.cloudnativepg_version = found;
        step.ok(`CloudNativePG ${found}`);
      },
    ],
    [
      'Check the Postgres cluster',
      async (step) => {
        const found = await orWithoutIt(
          new Skipped("CloudNativePG isn't installed"),
        );
        if (!found)
          return step.fail(
            `There is no CloudNativePG Cluster named ${config.postgres} in the namespace ${config.namespace}`,
          );
        if (!isReady(found))
          step.fail(
            `The Postgres cluster ${config.postgres} is not ready: ${text(found.status?.phase) || 'no status yet'}`,
          );
        const version = (
          found.status?.pgDataImageInfo as { majorVersion?: number } | undefined
        )?.majorVersion;
        if (version === POSTGRES_VERSION) {
          facts.postgres_version = String(version);
          step.ok(`Postgres ${version}`);
        } else if (version)
          step.fail(
            `The Postgres cluster ${config.postgres} runs Postgres ${version}. Zillsh needs ${POSTGRES_VERSION}`,
          );
        const parameters = (
          found.spec?.postgresql as
            { parameters?: Record<string, string> } | undefined
        )?.parameters;
        const problem = keepaliveProblem(parameters ?? {});
        if (problem)
          step.fail(`The Postgres cluster ${config.postgres} ${problem}`);
        else step.ok('Its keepalives notice a dead node');
      },
    ],
    [
      "Connect to Postgres as an instance's role",
      async (step) => {
        const found = await postgres.catch(() => null);
        if (!found || !isReady(found))
          throw new Skipped(
            `the Postgres cluster ${config.postgres} isn't ready`,
          );
        const role = name('role');
        await cluster.create<ClusterObject>({
          apiVersion: 'postgresql.cnpg.io/v1',
          kind: 'DatabaseRole',
          metadata: metadata('role'),
          spec: {
            cluster: { name: config.postgres },
            name: role,
            login: true,
            password: { mode: 'generate' },
            databaseRoleReclaimPolicy: 'delete',
          },
        });
        const applied = await until(timing.roleMs, timing.pollMs, async () => {
          const { status } =
            (await cluster.get({
              apiVersion: 'postgresql.cnpg.io/v1',
              kind: 'DatabaseRole',
              name: role,
            })) ?? {};
          return {
            done: status?.applied === true,
            last: text(status?.message),
          };
        });
        if (!applied.done)
          return step.fail(
            `CloudNativePG didn't make a role within ${timing.roleMs / 1000} seconds${applied.last ? `: ${tail(applied.last)}` : ''}`,
          );
        const { ok, output } = await runJob(
          cluster,
          job(
            'psql',
            restrictedPod([
              {
                ...container,
                command: ['psql', '-X', '-At', '-c', 'SELECT 1'],
                env: [
                  { name: 'PGHOST', value: `${config.postgres}-rw` },
                  { name: 'PGDATABASE', value: 'postgres' },
                  { name: 'PGUSER', value: role },
                  { name: 'PGCONNECT_TIMEOUT', value: '15' },
                  {
                    name: 'PGPASSWORD',
                    valueFrom: {
                      secretKeyRef: {
                        name: `${role}-password`,
                        key: 'password',
                      },
                    },
                  },
                ],
              },
            ]),
          ),
          wait,
        );
        if (ok)
          return step.ok('A new role can connect to the database postgres');
        if (output.includes('permission denied for database'))
          return step.fail(
            `Instances' roles may not connect to the database postgres, which Odoo uses for live messages. As Postgres's administrator, run: GRANT CONNECT ON DATABASE postgres TO PUBLIC`,
          );
        step.fail(`A new role can't connect to Postgres: ${tail(output)}`);
      },
    ],
    [
      'Share a volume between two pods',
      async (step) => {
        const volume = name('volume');
        await cluster.create<V1PersistentVolumeClaim>({
          apiVersion: 'v1',
          kind: 'PersistentVolumeClaim',
          metadata: metadata('volume'),
          spec: {
            accessModes: ['ReadWriteMany'],
            storageClassName: config.storageClass,
            resources: { requests: { storage: '1Gi' } },
          },
        });
        const started = Date.now();
        const madeVolume = async () => {
          const claim = await cluster.get<V1PersistentVolumeClaim>({
            apiVersion: 'v1',
            kind: 'PersistentVolumeClaim',
            name: volume,
          });
          if (claim?.status?.phase === 'Bound') return;
          const problem = (
            await cluster.events('PersistentVolumeClaim', volume)
          ).findLast((event) => event.reason === 'ProvisioningFailed')?.message;
          if (!problem) return;
          if (/storageclass\S* "[^"]*" not found/.test(problem))
            throw new CheckFailed(
              `There is no storage class ${config.storageClass} in this cluster: set instances.storageClass to one whose volumes many nodes can mount (ReadWriteMany)`,
            );
          if (Date.now() - started > timing.volumeMs)
            throw new CheckFailed(
              `The storage class ${config.storageClass} can't make a ReadWriteMany volume: ${tail(problem)}`,
            );
        };
        const half = (me: string, other: string) =>
          runJob(
            cluster,
            job(`storage-${me}`, {
              ...restrictedPod(
                [
                  {
                    ...container,
                    command: ['/opt/zillsh/bin/check-storage', me, other],
                    // The other pod may still be downloading the image.
                    env: [
                      {
                        name: 'ZILL_CHECK_WAIT',
                        value: String(Math.ceil(timing.jobMs / 1000)),
                      },
                    ],
                    volumeMounts: [{ name: 'volume', mountPath: '/volume' }],
                  },
                ],
                [
                  {
                    name: 'volume',
                    persistentVolumeClaim: { claimName: volume },
                  },
                ],
              ),
              // On two nodes, if there are two.
              affinity: {
                podAntiAffinity: {
                  preferredDuringSchedulingIgnoredDuringExecution: [
                    {
                      weight: 100,
                      podAffinityTerm: {
                        topologyKey: 'kubernetes.io/hostname',
                        labelSelector: {
                          matchExpressions: [
                            {
                              key: 'job-name',
                              operator: 'In',
                              values: [name('storage-a'), name('storage-b')],
                            },
                          ],
                        },
                      },
                    },
                  ],
                },
              },
            }),
            wait,
            madeVolume,
          );
        const pods = await Promise.all([half('a', 'b'), half('b', 'a')]);
        const bad = pods.find((pod) => !pod.ok);
        if (bad)
          return step.fail(
            `Two pods can't share a volume of the class ${config.storageClass}: ${tail(lastLine(bad.output))}. User 1000 must be able to write to a new volume, and every pod to read it`,
          );
        const shared = pods.map((pod) => storageResult(pod.output));
        const same = pods[0].node === pods[1].node;
        step.ok(
          `Two pods shared a volume of the class ${config.storageClass}: 8 MB written in ${Math.max(...shared.map((s) => s.write_ms))} ms, read in ${Math.max(...shared.map((s) => s.read_ms))} ms`,
        );
        if (same)
          step.warn(
            `Both pods ran on the node ${pods[0].node}: there is one node, or no room on another. Sharing between nodes is not checked`,
          );

        const error = shared.find((s) => s.lock_error)?.lock_error ?? null;
        const longest = Math.max(...shared.map((s) => s.lock_wait_max_ms ?? 0));
        facts.lock = error ? 'failed' : longest > SLOW_LOCK_MS ? 'slow' : 'ok';
        facts.lock_wait_max_ms = error ? null : longest;
        if (error)
          step.warn(
            `File locks don't work on this storage (${tail(error)}). Login links need them`,
          );
        else if (facts.lock === 'slow')
          step.warn(
            `File locks are slow on this storage: a pod waited ${longest} ms for one. Login links need them`,
          );
        else
          step.ok(`A pod waited at most ${longest} ms for a taken file lock`);
      },
    ],
    [
      'Get an address for an Ingress',
      async (step) => {
        const ingress = await cluster.create<V1Ingress>({
          apiVersion: 'networking.k8s.io/v1',
          kind: 'Ingress',
          metadata: {
            ...metadata('ingress'),
            annotations: config.ingressAnnotations,
          },
          spec: {
            ...(config.ingressClass && {
              ingressClassName: config.ingressClass,
            }),
            rules: [
              {
                // A name that never resolves, and no Service: it only asks for an address.
                host: `${name('ingress')}.invalid`,
                http: {
                  paths: [
                    {
                      path: '/',
                      pathType: 'Prefix',
                      backend: {
                        service: {
                          name: name('ingress'),
                          port: { number: 80 },
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        });
        const used = ingress.spec?.ingressClassName;
        if (!used)
          return step.warn(
            'No Ingress class is set, and the cluster has no default one: set instances.ingress.className, or instances may not be reached',
          );
        const address = await until(
          timing.ingressMs,
          timing.pollMs,
          async () => {
            const at = (
              await cluster.get<V1Ingress>({
                apiVersion: 'networking.k8s.io/v1',
                kind: 'Ingress',
                name: name('ingress'),
              })
            )?.status?.loadBalancer?.ingress?.[0];
            const last = at?.hostname || at?.ip;
            return { done: !!last, last };
          },
        );
        if (address.done)
          step.ok(`The Ingress class ${used} gave the address ${address.last}`);
        else
          step.warn(
            `The Ingress class ${used} gave no address within ${timing.ingressMs / 1000} seconds. Some controllers never do; otherwise check that the class exists and its controller runs`,
          );
      },
    ],
    [
      'Start the runtime image',
      async (step) => {
        const { ok, output } = await runJob(
          cluster,
          job(
            'image',
            restrictedPod([
              {
                ...container,
                command: [
                  'sh',
                  '-c',
                  'test -x /opt/zillsh/bin/run && test "$(id -u)" = 1000 && test -w /tmp && echo ready',
                ],
              },
            ]),
          ),
          wait,
        ).catch((error: unknown) => {
          // Here it is the finding, not what kept a check from telling.
          if (error instanceof ImageProblem)
            throw new CheckFailed(capital(error.message));
          throw error;
        });
        if (ok && output === 'ready') step.ok(`${config.runtimeImage} starts`);
        else
          step.fail(
            `The image ${config.runtimeImage} doesn't start as an instance's pod: ${tail(output)}`,
          );
      },
    ],
  ];

  try {
    const running = checks.map(async ([, check]) => {
      const step = new Step();
      try {
        await check(step);
      } catch (error) {
        if (error instanceof Skipped)
          step.lines.push(`skipping: [cluster] => ${error.message}`);
        else if (error instanceof ImageProblem)
          step.lines.push(
            "skipping: [cluster] => the runtime image can't be used: see its own check",
          );
        else if (error instanceof ClusterError || error instanceof CheckFailed)
          step.fail(capital(error.message));
        else throw error;
      }
      return step;
    });
    // All of them end before the clean-up, one with a bug in it too.
    const ended = Promise.allSettled(running);
    for (const [i, [title]] of checks.entries()) {
      header(title);
      const [step] = await Promise.allSettled([running[i]]);
      if (step.status === 'fulfilled') print(step.value);
    }
    for (const step of await ended)
      if (step.status === 'rejected') throw step.reason;
  } finally {
    header('Delete what the checks made');
    const step = new Step();
    await clean(cluster, `${CHECK}=${runId}`, step, timing);
    print(step);
  }
  return { failed, warnings, facts };
}

/** What the checks made that is still there. */
async function made(
  cluster: ClusterConnection,
  labels: string,
): Promise<KubernetesObject[]> {
  const lists = await Promise.all(
    MADE.map(([apiVersion, kind]) =>
      cluster
        .list(apiVersion, kind, labels)
        // A list's items don't say their kind.
        .then((items) => items.map((item) => ({ ...item, apiVersion, kind })))
        .catch((error: unknown) => {
          // Without CloudNativePG there is no role, and without a right to
          // list a kind, its check has said so.
          if (
            error instanceof ClusterError &&
            (error.unknownKind || error.code === 403)
          )
            return [];
          throw error;
        }),
    ),
  );
  return lists.flat();
}

/** Deletes what the checks made and waits until it is gone, pods included. Never throws: what stays is a warning. */
async function clean(
  cluster: ClusterConnection,
  labels: string,
  step: Step,
  timing: CheckTiming,
): Promise<void> {
  const names = (objects: KubernetesObject[]) =>
    objects.map(({ kind, metadata }) => `${kind} ${metadata?.name}`).join(', ');
  let left: KubernetesObject[] = [];
  try {
    left = await made(cluster, labels);
    if (left.length) step.ok(`Deleting ${names(left)}`);
    for (const { apiVersion, kind, metadata } of left)
      await cluster.delete({
        apiVersion: apiVersion!,
        kind: kind!,
        name: metadata!.name!,
      });
    const gone = await until(timing.cleanMs, timing.pollMs, async () => {
      left = await made(cluster, labels);
      for (const { metadata } of await cluster.pods(labels))
        left.push({ kind: 'Pod', metadata });
      return { done: !left.length, last: undefined };
    });
    if (gone.done) return step.ok('Nothing is left');
  } catch (error) {
    if (!(error instanceof ClusterError)) throw error;
    step.warn(`What the checks made may still be there: ${error.message}`);
    return;
  }
  step.warn(
    `Still there: ${names(left)}. The next check deletes it, or delete it with kubectl`,
  );
}

/** Asks every `pollMs` until done, for at most `ms`. The last answer. */
async function until<T>(
  ms: number,
  pollMs: number,
  ask: () => Promise<{ done: boolean; last: T }>,
): Promise<{ done: boolean; last: T }> {
  const end = Date.now() + ms;
  for (;;) {
    const answer = await ask();
    if (answer.done || Date.now() >= end) return answer;
    await sleep(pollMs);
  }
}

const text = (value: unknown) =>
  typeof value === 'string' ? value : undefined;
const capital = (message: string) =>
  message.charAt(0).toUpperCase() + message.slice(1);
const lastLine = (output: string) =>
  (output.split('\n').at(-1) ?? '').replace(/^Zillsh: /, '');

/** `[major, minor]` of `1.31.0` or `v1.37.4+k3s1`; null when it is neither. */
const minorOf = (version: string) => {
  const match = /^v?(\d+)\.(\d+)/.exec(version);
  return match && ([Number(match[1]), Number(match[2])] as const);
};

/** Why this version of CloudNativePG won't do; null when it will. */
export function cloudnativepgProblem(
  version: string,
  kubernetes: string,
): string | null {
  const has = minorOf(version);
  const on = minorOf(kubernetes);
  // A build of someone's own: its name says nothing.
  if (!has) return null;
  const below = (minor: number) =>
    has[0] < 1 || (has[0] === 1 && has[1] < minor);
  if (on && on[0] === 1 && on[1] >= 37 && below(31))
    return `CloudNativePG is ${version}, and Kubernetes ${on.join('.')} needs 1.31 or later`;
  return below(30)
    ? `CloudNativePG is ${version}, and Zillsh needs 1.30 or later`
    : null;
}

/** Seconds of a Postgres setting: `15`, `15s` or `2min`. */
const seconds = (value: string | undefined) => {
  const match = /^\s*(\d+)\s*(s|min)?\s*$/.exec(value ?? '');
  return match ? Number(match[1]) * (match[2] === 'min' ? 60 : 1) : 0;
};

/** What is wrong with the Postgres cluster's TCP keepalives; null when nothing is. */
export function keepaliveProblem(
  parameters: Record<string, string>,
): string | null {
  const [idle, interval, count] = ['idle', 'interval', 'count'].map((part) =>
    seconds(parameters[`tcp_keepalives_${part}`]),
  );
  const set =
    'tcp_keepalives_idle: "15", tcp_keepalives_interval: "5" and tcp_keepalives_count: "3" under postgresql.parameters';
  // 0, or none, is the system's: two hours.
  if (!idle || !interval || !count)
    return `lacks its TCP keepalives, without which a dead node's locks last about two hours. Set ${set}`;
  const notices = idle + interval * count;
  return notices > KEEPALIVE_MAX_S
    ? `notices a dead node only after ${notices} seconds. Set ${set}`
    : null;
}

interface StorageResult {
  write_ms: number;
  read_ms: number;
  lock_error: string | null;
  lock_wait_max_ms: number | null;
}

/** check-storage's last line (docs/architecture/runtime-image.md). */
function storageResult(output: string): StorageResult {
  const line = output.split('\n').at(-1) ?? '';
  try {
    return JSON.parse(line.replace(/^ZILLSH-RESULT /, '')) as StorageResult;
  } catch {
    throw new CheckFailed(`check-storage gave no result: ${tail(line)}`);
  }
}
