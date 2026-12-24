import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet, type RequestOptions } from 'node:https';
import { type Readable, Writable } from 'node:stream';
import { text } from 'node:stream/consumers';
import {
  CoreV1Api,
  type CoreV1Event,
  Exec,
  KubeConfig,
  type KubernetesObject,
  KubernetesObjectApi,
  PatchStrategy,
  type RequestContext,
  type V1Pod,
  type V1ResourceAttributes,
  type V1SelfSubjectAccessReview,
  type V1Status,
  VersionApi,
} from '@kubernetes/client-node';
import type { ClusterConfig } from '../../config/config.js';
import type { ExecResult } from '../ssh/ssh-exec.js';

// The only code that calls Kubernetes (decision 0017, point 15), with the
// official client. Nothing here is logged, and an error keeps Kubernetes's
// own message alone: the client's holds the whole answer and its headers.

const REQUEST_TIMEOUT_MS = 30_000;
/** The most one read of a container's output returns, in bytes. */
export const LOG_LIMIT = 10 * 1024 * 1024;
/** The most a command in a pod may print, in bytes: past it, the rest is left out. */
const MAX_OUTPUT = 8 * 1024 * 1024;

/** Any object, with the parts Zillsh reads of kinds the client has no type for. */
export interface ClusterObject extends KubernetesObject {
  spec?: Record<string, unknown>;
  status?: Record<string, unknown>;
}

/** The client's types are classes, and Zillsh's objects plain ones. */
export type Plain<T> = { [K in keyof T]: T[K] };

/** What names one object, in the instances' namespace. */
export interface ObjectRef {
  apiVersion: string;
  kind: string;
  name: string;
}

/** A call that failed, in words safe to log and show. */
export class ClusterError extends Error {
  constructor(
    message: string,
    /** Kubernetes's HTTP status; null when it didn't answer. */
    readonly code: number | null = null,
    /** The cluster has no such kind: what brings it isn't installed, or is too old. */
    readonly unknownKind = false,
  ) {
    super(message);
  }
}

/** Kubernetes's own message, or why it didn't answer. Never headers, a token or a whole body. */
export function clusterError(error: unknown): ClusterError {
  if (error instanceof ClusterError) return error;
  const { code, body, name, message, cause } = error as Error & {
    code?: unknown;
    body?: unknown;
    cause?: Error & { code?: string };
  };
  // First: a DOMException has a number of its own as its `code`, 23 for this one.
  if (name === 'TimeoutError')
    return new ClusterError(
      `Kubernetes did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds`,
    );
  if (typeof code === 'number') {
    if (code === 401)
      return new ClusterError("Kubernetes refused Zillsh's token", 401);
    let status = body;
    if (typeof body === 'string')
      try {
        status = JSON.parse(body);
      } catch {
        status = null;
      }
    const reason = (status as V1Status | null)?.message;
    return new ClusterError(reason || `Kubernetes answered ${code}`, code);
  }
  return new ClusterError(
    `Kubernetes can't be reached: ${cause?.message || cause?.code || message}`,
  );
}

/** The client's calls for objects of any kind, each with a time limit. */
class Objects extends KubernetesObjectApi {
  protected override requestPromise<T extends KubernetesObject>(
    context: RequestContext,
    ...rest: [type?: string]
  ): Promise<T> {
    context.setSignal(AbortSignal.timeout(REQUEST_TIMEOUT_MS));
    return super.requestPromise<T>(context, ...rest);
  }
}

/** Calls to the instances' namespace. Every one throws a ClusterError when it fails. */
export class ClusterConnection {
  private readonly objects: Objects;
  private readonly core: CoreV1Api;
  private readonly versions: VersionApi;

  constructor(
    readonly config: ClusterConfig,
    private readonly kube: KubeConfig,
  ) {
    this.objects = kube.makeApiClient(Objects);
    this.core = kube.makeApiClient(CoreV1Api);
    this.versions = kube.makeApiClient(VersionApi);
  }

  /** Kubernetes's version, such as `v1.37.4+k3s1`. Every account may ask. */
  async version(): Promise<string> {
    return (await this.call(() => this.versions.getCode())).gitVersion;
  }

  create<T extends KubernetesObject>(object: T): Promise<T> {
    return this.call(
      () =>
        this.objects.create<T>({
          ...object,
          metadata: Object.assign({}, object.metadata, {
            namespace: this.config.namespace,
          }),
        }),
      object,
    );
  }

  /** The object, or null when there is none of that name. */
  async get<T extends KubernetesObject = ClusterObject>(
    ref: ObjectRef,
  ): Promise<T | null> {
    try {
      return await this.call(
        () => this.objects.read(this.header(ref)) as Promise<unknown>,
        ref,
      ).then((object) => object as T);
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  }

  /** `labels` is a label selector: `a=b,c`. */
  async list<T extends KubernetesObject = ClusterObject>(
    apiVersion: string,
    kind: string,
    labels: string,
  ): Promise<T[]> {
    const list = await this.call(
      () =>
        this.objects.list<KubernetesObject>(
          apiVersion,
          kind,
          this.config.namespace,
          undefined,
          undefined,
          undefined,
          undefined,
          labels,
        ),
      { apiVersion, kind },
    );
    return list.items as T[];
  }

  /** Deletes it, and in the background what belongs to it. One that is gone is fine. */
  async delete(ref: ObjectRef): Promise<void> {
    try {
      await this.call(
        () =>
          this.objects.delete(
            this.header(ref),
            undefined,
            undefined,
            undefined,
            undefined,
            'Background',
          ),
        ref,
      );
    } catch (error) {
      if (!notFound(error)) throw error;
    }
  }

  pods(labels: string): Promise<V1Pod[]> {
    return this.list<V1Pod>('v1', 'Pod', labels);
  }

  /**
   * Makes the object, or brings the one of that name to it. Not for Jobs,
   * which are made once and never changed: Zillsh has no right to patch them.
   */
  apply<T extends KubernetesObject>(object: T): Promise<T> {
    return this.call(
      () =>
        this.objects.patch<T>(
          {
            ...object,
            metadata: Object.assign({}, object.metadata, {
              namespace: this.config.namespace,
            }),
          },
          undefined,
          undefined,
          'zillsh',
          true,
          PatchStrategy.ServerSideApply,
        ),
      object,
    );
  }

  /** How many pods a Deployment has. */
  async scale(deployment: string, replicas: number): Promise<void> {
    const ref = { apiVersion: 'apps/v1', kind: 'Deployment', name: deployment };
    await this.call(
      () =>
        this.objects.patch(
          { ...this.header(ref), spec: { replicas } } as KubernetesObject,
          undefined,
          undefined,
          'zillsh',
          undefined,
          PatchStrategy.MergePatch,
        ),
      ref,
    );
  }

  /**
   * What a container printed. `lines`: its last ones. `sinceSeconds`: only
   * what is that new. `timestamps`: each line starts with its time.
   * `previous`: of the container before its last restart. Never more than
   * LOG_LIMIT bytes, from the start of what was asked for.
   */
  logs(
    pod: string,
    {
      lines,
      ...options
    }: {
      container?: string;
      lines?: number;
      sinceSeconds?: number;
      timestamps?: boolean;
      previous?: boolean;
    } = {},
  ): Promise<string> {
    return this.call(() =>
      this.core.readNamespacedPodLog({
        name: pod,
        namespace: this.config.namespace,
        tailLines: lines,
        limitBytes: LOG_LIMIT,
        ...options,
      }),
    ).then((text) => text ?? '');
  }

  /**
   * What a container printed, each line with its time, oldest first, as it
   * comes: for logs of any length. `lines`, `sinceSeconds` and `previous` as
   * for `logs`. Aborting `signal` ends it at any time.
   */
  async logStream(
    pod: string,
    {
      container,
      lines,
      sinceSeconds,
      previous = false,
    }: {
      container: string;
      lines?: number;
      sinceSeconds?: number;
      previous?: boolean;
    },
    signal: AbortSignal,
  ): Promise<Readable> {
    const url = new URL(
      `${this.kube.getCurrentCluster()?.server}/api/v1/namespaces/${this.config.namespace}/pods/${encodeURIComponent(pod)}/log`,
    );
    url.search = new URLSearchParams({
      container,
      timestamps: 'true',
      previous: String(previous),
      ...(lines && { tailLines: String(lines) }),
      ...(sinceSeconds && { sinceSeconds: String(sinceSeconds) }),
    }).toString();
    return this.call(async () => {
      const options: RequestOptions = {};
      await this.kube.applyToHTTPSOptions(options);
      const answer = await new Promise<IncomingMessage>((resolve, reject) => {
        const get = url.protocol === 'http:' ? httpGet : httpsGet;
        // The listeners stay: an abort after the answer began is an error too.
        get(url, { ...options, signal }, (response) =>
          resolve(response.on('error', () => undefined)),
        ).on('error', reject);
      });
      if (answer.statusCode === 200) return answer;
      throw Object.assign(new Error('refused'), {
        code: answer.statusCode,
        body: await text(answer),
      });
    });
  }

  /**
   * Starts a command in a container. Its output goes to `stdout` and
   * `stderr`; with `stdin` it gets a terminal. `onEnd` is called once, with
   * its exit code: null when the connection was lost, or it couldn't start,
   * and then with the reason. Closing the connection doesn't end the command.
   */
  async exec(
    pod: string,
    container: string,
    command: string[],
    {
      stdout,
      stderr = null,
      stdin = null,
      onEnd,
    }: {
      stdout: Writable;
      stderr?: Writable | null;
      stdin?: Readable | null;
      onEnd: (exitCode: number | null, reason: string) => void;
    },
  ): Promise<{ close: () => void }> {
    let status: V1Status | undefined;
    const opening = new Exec(this.kube)
      .exec(
        this.config.namespace,
        pod,
        container,
        command,
        stdout,
        stderr,
        stdin,
        stdin !== null,
        (ended) => (status = ended),
      )
      // A refused WebSocket is an event that holds the request, token included.
      .catch((event: { message?: string }) => {
        const code = /Unexpected server response: (\d+)/.exec(
          event.message ?? '',
        );
        throw code
          ? Object.assign(new Error('refused'), { code: Number(code[1]) })
          : new Error(event.message);
      });
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new DOMException('timeout', 'TimeoutError'));
        opening.then(
          (socket) => socket.close(),
          () => undefined,
        );
      }, REQUEST_TIMEOUT_MS);
    });
    const socket = await this.call(() => Promise.race([opening, late])).finally(
      () => clearTimeout(timer),
    );
    socket.on('close', () => {
      const cause = status?.details?.causes?.find(
        ({ reason }) => reason === 'ExitCode',
      );
      onEnd(
        status?.status === 'Success' ? 0 : cause ? Number(cause.message) : null,
        status?.message ?? 'the connection was lost',
      );
    });
    return { close: () => socket.close() };
  }

  /** Runs a command in a container to its end, as SshExec.run does on a server. */
  async run(
    pod: string,
    container: string,
    command: string[],
    { timeoutMs = 30_000 } = {},
  ): Promise<ExecResult> {
    let size = 0;
    const collector = () => {
      const chunks: Buffer[] = [];
      const stream = new Writable({
        write(chunk: Buffer, _encoding, done) {
          size += chunk.length;
          if (size <= MAX_OUTPUT) chunks.push(chunk);
          done();
        },
      }).on('error', () => undefined);
      return { stream, text: () => Buffer.concat(chunks).toString('utf8') };
    };
    const out = collector();
    const err = collector();
    let ended!: (end: { exitCode: number | null; reason: string }) => void;
    const end = new Promise<{ exitCode: number | null; reason: string }>(
      (resolve) => (ended = resolve),
    );
    const { close } = await this.exec(pod, container, command, {
      stdout: out.stream,
      stderr: err.stream,
      onEnd: (exitCode, reason) => ended({ exitCode, reason }),
    });
    const timer = setTimeout(() => {
      ended({
        exitCode: null,
        reason: `it didn't end within ${timeoutMs / 1000} seconds`,
      });
      close();
    }, timeoutMs);
    const { exitCode, reason } = await end;
    clearTimeout(timer);
    return {
      exitCode,
      stdout: out.text(),
      stderr: err.text() || (exitCode === null ? reason : ''),
    };
  }

  /** The events about one object, oldest first. */
  async events(kind: string, name: string): Promise<CoreV1Event[]> {
    const { items } = await this.call(() =>
      this.core.listNamespacedEvent({
        namespace: this.config.namespace,
        fieldSelector: `involvedObject.kind=${kind},involvedObject.name=${name}`,
      }),
    );
    const at = (event: CoreV1Event) =>
      new Date(
        event.lastTimestamp ?? event.eventTime ?? event.firstTimestamp ?? 0,
      ).getTime();
    return items.sort((a, b) => at(a) - at(b));
  }

  /** Whether Zillsh's account may do this in the namespace. */
  async may(attributes: Plain<V1ResourceAttributes>): Promise<boolean> {
    const object = {
      apiVersion: 'authorization.k8s.io/v1',
      kind: 'SelfSubjectAccessReview',
      metadata: {},
      spec: {
        resourceAttributes: {
          ...attributes,
          namespace: this.config.namespace,
        },
      },
    };
    const review = await this.call(
      () => this.objects.create<V1SelfSubjectAccessReview>(object),
      object,
    );
    return review.status?.allowed === true;
  }

  private header({ apiVersion, kind, name }: ObjectRef) {
    return {
      apiVersion,
      kind,
      metadata: { name, namespace: this.config.namespace },
    };
  }

  private async call<T>(
    call: () => Promise<T>,
    object?: { apiVersion?: string; kind?: string },
  ): Promise<T> {
    try {
      return await call();
    } catch (error) {
      // The client asks for an API group's kinds before its first call to it,
      // and says these two when there is no such group, or no such kind.
      const { message, code } = error as Error & { code?: unknown };
      if (
        object &&
        (message.startsWith('Unrecognized API version and kind') ||
          (code === 404 &&
            message.startsWith('Failed to fetch resource metadata')))
      )
        throw new ClusterError(
          `This cluster has no ${object.kind} (${object.apiVersion})`,
          404,
          true,
        );
      throw clusterError(error);
    }
  }
}

const notFound = (error: unknown) =>
  error instanceof ClusterError && error.code === 404 && !error.unknownKind;

/** Connects to the cluster Zillsh runs in: with the pod's own token, or in development with KUBECONFIG. */
export class ClusterClient {
  constructor(private readonly config: ClusterConfig | undefined) {}

  /**
   * A new connection for each run: the kubeconfig may have appeared or
   * changed since the last one. A pod's token is read again as Kubernetes
   * renews it. Throws a ClusterError; whether the cluster answers shows at
   * the first call.
   */
  connect(): ClusterConnection {
    if (!this.config)
      throw new ClusterError(
        "Zillsh isn't set up to run Odoo in a cluster: turn on instances.enabled in its Helm chart",
      );
    const kube = new KubeConfig();
    if (this.config.kubeconfig)
      try {
        kube.loadFromFile(this.config.kubeconfig);
      } catch (error) {
        // Never the parser's message: it may quote the file, which holds a token.
        throw new ClusterError(
          (error as { code?: string }).code === 'ENOENT'
            ? `Kubernetes can't be reached: there is no file ${this.config.kubeconfig} (KUBECONFIG)`
            : `Kubernetes can't be reached: ${this.config.kubeconfig} (KUBECONFIG) can't be read`,
        );
      }
    else kube.loadFromCluster();
    return new ClusterConnection(this.config, kube);
  }
}
