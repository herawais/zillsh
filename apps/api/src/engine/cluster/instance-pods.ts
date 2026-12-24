import type { V1ContainerStatus, V1Pod } from '@kubernetes/client-node';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import type { Instance } from '../../modules/instances/entities.js';
import { databaseOf } from '../../modules/instances/rules.js';
import type { ExecResult } from '../ssh/ssh-exec.js';
import type { Terminal, TerminalEvents } from '../ssh/shell-sessions.js';
import {
  type ClusterClient,
  type ClusterConnection,
  ClusterError,
  clusterError,
} from './cluster-client.js';
import { roleName } from './instance-files.js';
import { partOf } from './instance-objects.js';
import {
  matching,
  merged,
  newestOf,
  type Part,
  pageOf,
  podLines,
  shown,
  SPARE,
} from './pod-log.js';

/** The container Odoo runs in, in the pods of its Deployment. */
const ODOO = 'odoo';
/** A page is read within this, or refused. */
const PAGE_MS = 30_000;
/** The most a page holds, in characters, however many lines were asked for. */
const PAGE_SIZE = 8 * 1024 * 1024;

type Of = Pick<Instance, 'id' | 'databaseName'>;

/** None of the instance's Odoo pods runs, as during an update. */
export class NoPod extends Error {
  constructor() {
    super("None of the instance's pods is running now: try again in a moment");
  }
}

const statusOf = (pod: V1Pod): V1ContainerStatus | undefined =>
  pod.status?.containerStatuses?.find(({ name }) => name === ODOO);

/** One container's output: the one that runs or ended last, or the one before its restart. */
interface Source {
  pod: string;
  /** The pod is on its way out: its node may be gone, and its log with it. */
  leaving: boolean;
  previous: boolean;
}

/**
 * What a person looks at in an instance's Odoo pods (decision 0017, points
 * 22 and 23): their logs, a shell, and commands that read. A contract, as
 * SshExec and ShellSessions are for a server. Callers have checked that the
 * instance is the team's.
 */
export class InstancePods {
  constructor(private readonly client: ClusterClient) {}

  /**
   * A page of the log: the newest `lines`, before the time of the cursor
   * `before` when given, with the text `grep` in them when given. `pods` are
   * those it was read from.
   */
  async log(
    instanceId: string,
    { lines, before, grep }: { lines: number; before?: string; grep?: string },
  ): Promise<{ lines: string[]; cursor: string | null; pods: string[] }> {
    const cluster = this.client.connect();
    const sources = await this.sources(cluster, instanceId);
    const signal = AbortSignal.timeout(PAGE_MS);
    const until = before?.replace(/^t=/, '');
    const found = grep === undefined ? () => true : matching(grep);
    const limits = {
      count: lines + SPARE,
      size: Math.floor(PAGE_SIZE / Math.max(sources.length, 1)),
    };
    const parts = await Promise.all(
      sources.map(async (source): Promise<Part> => {
        const read = (tail?: number) =>
          newestOf(
            this.lines(cluster, source, { lines: tail }, signal),
            limits,
            (line) => (!until || line.time < until) && found(line),
          );
        let part: Part | undefined;
        if (!until && grep === undefined) {
          const last = await read(limits.count);
          // Kubernetes counts the pieces of a very long line as lines, so
          // fewer than asked for may still not be all of them.
          if (last.floor || last.lines.length === limits.count)
            part = { ...last, floor: last.floor || last.lines[0].time };
        }
        part ??= await read();
        return {
          ...part,
          lines: part.lines.map((line) => ({
            ...line,
            text: shown(source.pod, line),
          })),
        };
      }),
    );
    return {
      ...pageOf(parts, lines),
      pods: [...new Set(sources.map(({ pod }) => pod))],
    };
  }

  /**
   * Writes the log of the last `seconds` to `out`, oldest line first, as
   * SshExec.stream does a server's: waiting when `out` is full, up to
   * `maxBytes`, and then `cut`. Throws when Kubernetes stops sending, after
   * `timeoutMs`, or when `out` closes. `out` is left open.
   */
  async download(
    instanceId: string,
    seconds: number,
    out: Writable,
    { maxBytes, timeoutMs = 300_000 }: { maxBytes: number; timeoutMs?: number },
  ): Promise<{ cut: boolean }> {
    const stop = new AbortController();
    const closed = () => stop.abort();
    out.once('close', closed);
    const signal = AbortSignal.any([
      stop.signal,
      AbortSignal.timeout(timeoutMs),
    ]);
    let sent = 0;
    let ready: string[] = [];
    let waiting = 0;
    const send = async () => {
      const room = out.write(ready.join(''));
      ready = [];
      waiting = 0;
      if (!room) await once(out, 'drain', { signal });
    };
    try {
      const cluster = this.client.connect();
      const sources = await this.sources(cluster, instanceId);
      const logs = sources.map(async function* (
        this: InstancePods,
        source: Source,
      ) {
        const options = { sinceSeconds: seconds };
        for await (const line of this.lines(cluster, source, options, signal))
          yield { ...line, text: `${shown(source.pod, line)}\n` };
      }, this);
      for await (const { text } of merged(logs)) {
        const bytes = Buffer.byteLength(text);
        if (sent + bytes > maxBytes) {
          await send();
          return { cut: true };
        }
        sent += bytes;
        waiting += bytes;
        ready.push(text);
        if (waiting > 64 * 1024) await send();
      }
      await send();
      return { cut: false };
    } finally {
      out.off('close', closed);
      stop.abort();
    }
  }

  /**
   * A shell in one of the pods, as Odoo's own user, for ShellSessions. The
   * pod mounts the release read-only. Its environment is the pod's, with
   * where the database is, so that `psql` opens it as on a server.
   */
  async shell(
    instance: Of,
    { cols, rows }: { cols: number; rows: number },
    { onData, onEnd }: TerminalEvents,
  ): Promise<Terminal> {
    const cluster = this.client.connect();
    const pod = await this.running(cluster, instance.id);
    // Its bash's own name, by which it is ended: Kubernetes leaves a command
    // running when the connection to it closes.
    const name = `zillsh-${randomUUID()}`;
    const script =
      'stty cols "$1" rows "$2"; cd; export TERM=xterm-256color; exec -a "$0" bash -l';
    const hangUp = () =>
      cluster
        .run(pod, ODOO, ['pkill', '-HUP', '-f', name], { timeoutMs: 5000 })
        .catch(() => undefined); // its pod is gone, and it with the pod
    const stdin = new PassThrough().on('error', () => undefined);
    const stdout = new Writable({
      write(chunk: Buffer, _encoding, done) {
        onData(chunk);
        done();
      },
    }).on('error', () => undefined);
    const { close } = await cluster.exec(
      pod,
      ODOO,
      withDatabase(cluster, instance, [
        'bash',
        '-c',
        script,
        name,
        String(cols),
        String(rows),
      ]),
      {
        stdin,
        stdout,
        onEnd: (exitCode) => {
          onEnd();
          // The connection was lost, or closed below: the shell may still run.
          if (exitCode === null) void hangUp();
        },
      },
    );
    return {
      write: (data) => void stdin.write(data),
      end: async () => {
        await hangUp();
        close();
      },
    };
  }

  /** Runs a command in one of the pods, with the instance's database in its environment. */
  async run(
    instance: Of,
    command: string[],
    options: { timeoutMs?: number } = {},
  ): Promise<ExecResult> {
    const cluster = this.client.connect();
    const pod = await this.running(cluster, instance.id);
    return cluster.run(
      pod,
      ODOO,
      withDatabase(cluster, instance, command),
      options,
    );
  }

  /** A pod whose Odoo runs and that isn't stopping: one that answers, if there is one. */
  private async running(
    cluster: ClusterConnection,
    instanceId: string,
  ): Promise<string> {
    const pods = (await cluster.pods(partOf(instanceId, ODOO))).filter(
      (pod) =>
        !pod.metadata?.deletionTimestamp && statusOf(pod)?.state?.running,
    );
    const pod = pods.find((one) => statusOf(one)?.ready) ?? pods[0];
    if (!pod) throw new NoPod();
    return pod.metadata!.name!;
  }

  private async sources(
    cluster: ClusterConnection,
    instanceId: string,
  ): Promise<Source[]> {
    return (await cluster.pods(partOf(instanceId, ODOO))).flatMap((pod) => {
      const { state, lastState } = statusOf(pod) ?? {};
      const source = {
        pod: pod.metadata!.name!,
        leaving: pod.metadata?.deletionTimestamp !== undefined,
      };
      return [
        ...(lastState?.terminated ? [{ ...source, previous: true }] : []),
        ...(state?.running || state?.terminated
          ? [{ ...source, previous: false }]
          : []),
      ];
    });
  }

  /** What is left of one container's log. */
  private async *lines(
    cluster: ClusterConnection,
    { pod, leaving, previous }: Source,
    options: { lines?: number; sinceSeconds?: number },
    signal: AbortSignal,
  ) {
    let stream;
    try {
      stream = await cluster.logStream(
        pod,
        { container: ODOO, previous, ...options },
        signal,
      );
    } catch (error) {
      // Gone since it was listed; or on a node that is gone, whose pods stay
      // in the list. Any other failure is the reader's to know.
      const gone =
        error instanceof ClusterError &&
        (error.code === 400 || error.code === 404 || leaving);
      if (gone && !signal.aborted) return;
      throw error;
    }
    try {
      yield* podLines(stream);
    } catch (error) {
      throw clusterError(error);
    }
  }
}

/** The command, with where the instance's database is. Its password is in the pod's own environment. */
const withDatabase = (
  { config }: ClusterConnection,
  instance: Of,
  command: string[],
) => [
  'env',
  `PGHOST=${config.postgres}-rw`,
  `PGUSER=${roleName(instance.id)}`,
  `PGDATABASE=${databaseOf(instance)}`,
  ...command,
];
