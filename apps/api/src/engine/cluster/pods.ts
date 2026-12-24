import type {
  V1Container,
  V1ContainerStatus,
  V1Job,
  V1Pod,
  V1PodSpec,
  V1Volume,
} from '@kubernetes/client-node';
import {
  type ClusterConnection,
  ClusterError,
  LOG_LIMIT,
  type Plain,
} from './cluster-client.js';

/** On everything Zillsh makes in the namespace. */
export const MANAGED = { 'app.kubernetes.io/managed-by': 'zillsh' };

/** A Job, or something else in the cluster, that failed: words for the user. */
export class CheckFailed extends Error {}
/** A pod whose image can't be pulled or run: the image's fault, whatever the pod was for. */
export class ImageProblem extends CheckFailed {}

const IMAGE_REASONS = [
  'ImagePullBackOff',
  'InvalidImageName',
  'ErrImageNeverPull',
  'ImageInspectError',
];
const TAIL = 500;
/** How long Kubernetes may fail to answer a run that waits for something, before the run fails. */
const UNANSWERED_MS = 2 * 60_000;
/** Before a pod that isn't there counts as refused. */
const REFUSED_MS = 15_000;

/**
 * A pod that meets the `restricted` standard, as every pod of an instance
 * does (decision 0017, point 8): the runtime image's user, no capability, a
 * read-only root, and no Kubernetes token. Each container gets a /tmp of its
 * own, in memory for those named in `memoryTmp`. `init` run first, in order.
 */
export function restrictedPod(
  containers: Plain<V1Container>[],
  volumes: V1Volume[] = [],
  {
    init = [],
    memoryTmp = [],
  }: { init?: Plain<V1Container>[]; memoryTmp?: string[] } = {},
): Plain<V1PodSpec> {
  const restricted = (container: Plain<V1Container>) => ({
    ...container,
    securityContext: {
      allowPrivilegeEscalation: false,
      readOnlyRootFilesystem: true,
      capabilities: { drop: ['ALL'] },
    },
    volumeMounts: [
      { name: `tmp-${container.name}`, mountPath: '/tmp' },
      ...(container.volumeMounts ?? []),
    ],
  });
  return {
    automountServiceAccountToken: false,
    enableServiceLinks: false,
    securityContext: {
      runAsNonRoot: true,
      runAsUser: 1000,
      runAsGroup: 1000,
      fsGroup: 1000,
      // Not every file of a big filestore, at each start.
      fsGroupChangePolicy: 'OnRootMismatch',
      seccompProfile: { type: 'RuntimeDefault' },
    },
    ...(init.length && { initContainers: init.map(restricted) }),
    containers: containers.map(restricted),
    volumes: [
      ...[...init, ...containers].map(({ name }) => ({
        name: `tmp-${name}`,
        emptyDir: memoryTmp.includes(name) ? { medium: 'Memory' } : {},
      })),
      ...volumes,
    ],
  };
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Asks every `pollMs` until `ask` gives something, for at most `timeoutMs`:
 * then null. Kubernetes may fail to answer for a while, as when it restarts.
 */
export async function poll<T>(
  { pollMs, timeoutMs }: { pollMs: number; timeoutMs: number },
  ask: () => Promise<T | null | undefined>,
): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  let answered = Date.now();
  for (;;) {
    try {
      const answer = await ask();
      if (answer !== null && answer !== undefined) return answer;
      answered = Date.now();
    } catch (error) {
      const passing =
        error instanceof ClusterError &&
        (error.code === null || error.code === 429 || error.code >= 500);
      if (!passing || Date.now() - answered > UNANSWERED_MS) throw error;
    }
    if (Date.now() >= end) return null;
    await sleep(pollMs);
  }
}

const statusesOf = (pod: V1Pod | undefined): V1ContainerStatus[] => [
  ...(pod?.status?.initContainerStatuses ?? []),
  ...(pod?.status?.containerStatuses ?? []),
];

/** Throws an ImageProblem when a container of the pod can't have its image. */
export function checkImage(cluster: ClusterConnection, pod: V1Pod | undefined) {
  for (const { state } of statusesOf(pod))
    if (state?.waiting?.reason && IMAGE_REASONS.includes(state.waiting.reason))
      throw new ImageProblem(
        `the image ${cluster.config.runtimeImage} can't be used: ${tail(state.waiting.message || state.waiting.reason)}`,
      );
}

/**
 * Throws when Kubernetes refuses to make the pods of a Job or a ReplicaSet:
 * a quota, a policy or the namespace's standard. It may still pass for a
 * moment in a new namespace, before its default account exists.
 */
async function checkRefused(
  cluster: ClusterConnection,
  kind: string,
  name: string,
) {
  const refused = (await cluster.events(kind, name)).findLast(
    (event) => event.reason === 'FailedCreate',
  );
  if (refused)
    throw new CheckFailed(
      `Kubernetes refuses its pod: ${tail(refused.message ?? '')}`,
    );
}

/** Why a pod doesn't start or end, as Kubernetes says it: ": …", or "". */
export async function whyWaiting(
  cluster: ClusterConnection,
  pod: V1Pod | undefined,
): Promise<string> {
  const waiting = statusesOf(pod).find(
    // The containers after an init container only wait for it.
    ({ state }) => state?.waiting && state.waiting.reason !== 'PodInitializing',
  )?.state?.waiting;
  const unscheduled = pod?.status?.conditions?.find(
    ({ type, status }) => type === 'PodScheduled' && status === 'False',
  );
  const why =
    waiting?.message ||
    unscheduled?.message ||
    (pod &&
      (await cluster.events('Pod', pod.metadata!.name!)).at(-1)?.message) ||
    waiting?.reason;
  return why ? `: ${tail(why)}` : '';
}

export interface JobEnd {
  ok: boolean;
  /** The end of what it printed. */
  output: string;
  node: string | undefined;
}

/**
 * Creates a Job of one container and waits for its end. Throws a CheckFailed
 * when its pod can't start, or doesn't end within `timeoutMs`, with the reason
 * Kubernetes gives. `stop` ends the wait early, by throwing.
 */
export async function runJob(
  cluster: ClusterConnection,
  job: V1Job,
  { pollMs, timeoutMs }: { pollMs: number; timeoutMs: number },
  stop: () => Promise<void> = () => Promise.resolve(),
): Promise<JobEnd> {
  await cluster.create(job);
  const name = job.metadata!.name!;
  const started = Date.now();
  for (;;) {
    await sleep(pollMs);
    const [pod] = await cluster.pods(`job-name=${name}`);
    const container = pod?.status?.containerStatuses?.[0];
    if (pod?.status?.phase === 'Succeeded' || pod?.status?.phase === 'Failed') {
      const ended = container?.state?.terminated;
      const output = (
        await cluster.logs(pod.metadata!.name!, { lines: 100 })
      ).trim();
      return {
        ok: pod.status.phase === 'Succeeded',
        output:
          output ||
          `its pod ended: ${ended?.message || ended?.reason || pod.status.message || pod.status.reason || 'no reason given'}`,
        node: pod.spec?.nodeName,
      };
    }
    checkImage(cluster, pod);
    await stop();

    const waited = Date.now() - started;
    if (!pod && waited > REFUSED_MS) await checkRefused(cluster, 'Job', name);
    if (waited > timeoutMs)
      throw new CheckFailed(
        `its pod didn't end within ${Math.round(timeoutMs / 1000)} seconds${await whyWaiting(cluster, pod)}`,
      );
  }
}

/** The start of a script's last line when it is done, and of its reason when it failed (runtime-image.md). */
const RESULT = 'ZILLSH-RESULT ';
const REASON = 'Zillsh: ';
/** An instance's code can print without end: past this, a container's lines are left out of the run's log. */
const MAX_LOG = 5 * 1024 * 1024;
const TOO_MUCH = '[WARNING]: This step prints too much: the rest is left out';
/** A script's result and its reason are among its last lines (runtime-image.md). */
const LAST_LINES = 20;

/** One container's output, read again and again as it grows: each line once. */
export class ContainerLog {
  /** Its last `ZILLSH-RESULT`: data from the instance, to be checked. */
  result: string | null = null;
  /** Its last `Zillsh: …`, without that start. */
  reason: string | null = null;
  private size = 0;
  /** The time of the last line read, and the lines of that very time. */
  private last = '';
  private seen: string[] = [];
  /** When everything until then was read, by this machine's clock. */
  private readAt: number | null = null;

  constructor(private readonly line: (line: string) => void) {}

  /** Reads what is new. `ended`: the container has, so its last line is whole. */
  async read(
    cluster: ClusterConnection,
    pod: string,
    container: string,
    ended: boolean,
  ): Promise<void> {
    const now = Date.now();
    // Once it has printed too much, only its last lines matter.
    const last = this.size > MAX_LOG;
    const text = await cluster.logs(pod, {
      container,
      timestamps: true,
      ...(last
        ? { lines: LAST_LINES }
        : this.readAt !== null && {
            sinceSeconds: Math.ceil((now - this.readAt) / 1000) + 5,
          }),
    });
    // A read that reached its limit stops anywhere, in the middle of what is
    // new: its whole lines are taken, and the rest counts as too much.
    const cut = Buffer.byteLength(text) > LOG_LIMIT - 4096;
    const whole = cut ? text.slice(0, text.lastIndexOf('\n') + 1) : text;
    if (this.add(whole, ended)) this.readAt = now;
    if (!cut || last) return;
    if (this.size <= MAX_LOG) {
      this.size = MAX_LOG + 1;
      this.line(TOO_MUCH);
    }
    if (ended) await this.read(cluster, pod, container, ended);
  }

  /** Takes lines `<time> <text>`; false when the last one isn't whole yet. */
  add(text: string, ended: boolean): boolean {
    const lines = text.split('\n');
    const rest = lines.pop() as string;
    if (rest && ended) lines.push(rest);
    for (const raw of lines) {
      const at = raw.indexOf(' ');
      const time = sortable(raw.slice(0, at));
      if (time < this.last || (time === this.last && this.seen.includes(raw)))
        continue;
      if (time > this.last) this.seen = [];
      this.last = time;
      this.seen.push(raw);
      this.take(raw.slice(at + 1));
    }
    return !rest || ended;
  }

  private take(line: string) {
    if (line.startsWith(RESULT)) {
      this.result = line.slice(RESULT.length);
      return;
    }
    if (line.startsWith(REASON)) this.reason = line.slice(REASON.length);
    if (this.size > MAX_LOG) return;
    this.size += line.length;
    this.line(this.size > MAX_LOG ? TOO_MUCH : line);
  }
}

/** `2026-12-23T10:00:00.12Z` with nine decimals: Kubernetes drops the last zeros. */
function sortable(time: string): string {
  const [seconds, decimals = ''] = time.replace(/Z$/, '').split('.');
  return `${seconds}.${decimals.padEnd(9, '0')}`;
}

/**
 * Creates a Job, then with `after` what its pod waits for, and follows its
 * containers one after the other: their output goes to `line`. The results
 * they printed, by container. Throws a CheckFailed when one fails, when the
 * pod doesn't start within `startMs`, or end within `timeoutMs`.
 */
export async function followJob(
  cluster: ClusterConnection,
  job: V1Job,
  line: (line: string) => void,
  {
    pollMs,
    startMs,
    timeoutMs,
  }: { pollMs: number; startMs: number; timeoutMs: number },
  after: (job: V1Job) => Promise<unknown>,
): Promise<Record<string, string | null>> {
  const made = await cluster.create(job);
  await after(made);
  const name = job.metadata!.name!;
  const logs = new Map<string, ContainerLog>();
  const ended = new Set<string>();
  const begun = Date.now();
  let seen: V1Pod | undefined;

  const done = await poll({ pollMs, timeoutMs }, async () => {
    const [pod] = await cluster.pods(`job-name=${name}`);
    if (!pod && seen)
      throw new CheckFailed(
        'its pod was deleted, or its node is gone: try again',
      );
    seen = pod;
    if (!pod) {
      if (Date.now() - begun > REFUSED_MS)
        await checkRefused(cluster, 'Job', name);
    } else {
      checkImage(cluster, pod);
      for (const status of statusesOf(pod)) {
        const { terminated, running } = status.state ?? {};
        if (ended.has(status.name) || !(terminated || running)) continue;
        const log = logs.get(status.name) ?? new ContainerLog(line);
        logs.set(status.name, log);
        await log.read(
          cluster,
          pod.metadata!.name!,
          status.name,
          terminated !== undefined,
        );
        if (!terminated) continue;
        ended.add(status.name);
        if (terminated.reason === 'OOMKilled')
          throw new CheckFailed(
            `the step ${status.name} ran out of memory (its limit is ${limitOf(pod, status.name)})`,
          );
        if (terminated.exitCode !== 0)
          throw new CheckFailed(
            log.reason ??
              `the step ${status.name} ended with status ${terminated.exitCode}: see the log above`,
          );
      }
      if (pod.status?.phase === 'Failed')
        throw new CheckFailed(
          `its pod failed: ${tail(pod.status.message || pod.status.reason || 'no reason given')}`,
        );
      if (pod.status?.phase === 'Succeeded') return true;
    }
    if (!logs.size && Date.now() - begun > startMs)
      throw new CheckFailed(
        `its pod didn't start within ${Math.round(startMs / 60_000)} minutes${await whyWaiting(cluster, pod)}`,
      );
    return null;
  });
  if (!done)
    throw new CheckFailed(
      `it didn't end within ${Math.round(timeoutMs / 60_000)} minutes`,
    );
  return Object.fromEntries([...logs].map(([of, log]) => [of, log.result]));
}

const limitOf = (pod: V1Pod, name: string) =>
  [...(pod.spec?.initContainers ?? []), ...(pod.spec?.containers ?? [])].find(
    (container) => container.name === name,
  )?.resources?.limits?.memory ?? 'its node’s';

/** The last characters of a message, on one line. */
export function tail(text: string): string {
  const line = text.replace(/\s*\n\s*/g, ' ').trim();
  return line.length > TAIL ? `…${line.slice(-TAIL)}` : line;
}
