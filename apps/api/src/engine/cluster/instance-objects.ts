// What an instance is in a cluster (decision 0017, point 11), as Kubernetes
// objects. Everything is named after its id and labelled with it.
import { createHash } from 'node:crypto';
import type {
  KubernetesObject,
  V1Container,
  V1Deployment,
  V1Job,
  V1PodSpec,
  V1Volume,
} from '@kubernetes/client-node';
import type { ClusterConfig } from '../../config/config.js';
import type { ObjectRef, Plain } from './cluster-client.js';
import {
  GEVENT_PORT,
  HTTP_PORT,
  type Mail,
  MAIL_GUARD,
  nginxSite,
  type OdooConf,
  roleName,
  SITE_PORT,
  type SiteDomain,
} from './instance-files.js';
import { CATCHER } from './mail-catcher.js';
import { MANAGED, restrictedPod } from './pods.js';

export const INSTANCE = 'zillsh/instance';
/** The run that made it, or brought it to what it is. */
export const RUN = 'zillsh/run';
/** `odoo`, `nginx`, or `job`: a run's Jobs and what they read, gone when it ends. */
export const PART = 'zillsh/part';
/** On Odoo's pods whose mail the catcher gets: `caught`. */
const MAIL = 'zillsh/mail';
const GUARD = 'mail-guard';

/** Every kind an instance has objects of, in an order they can be deleted in. */
export const KINDS = [
  ['networking.k8s.io/v1', 'Ingress'],
  ['apps/v1', 'Deployment'],
  ['batch/v1', 'Job'],
  ['postgresql.cnpg.io/v1', 'Database'],
  ['postgresql.cnpg.io/v1', 'DatabaseRole'],
  ['v1', 'Service'],
  ['v1', 'ConfigMap'],
  ['v1', 'Secret'],
  ['v1', 'PersistentVolumeClaim'],
  ['networking.k8s.io/v1', 'NetworkPolicy'],
] as const;

/** What the build and database steps, and Odoo, may use: as the limit of an instance on a server. */
const MEMORY = '2Gi';
/** How long pods wait on a node that doesn't answer before they start elsewhere: Kubernetes's own is 300. */
const GONE_NODE_S = 30;

export const labelsOf = (instanceId: string) => `${INSTANCE}=${instanceId}`;
export const partOf = (instanceId: string, part: string) =>
  `${labelsOf(instanceId)},${PART}=${part}`;
/** The Jobs of backups' zips, and what those read: of no instance. */
export const EXPORTS = `${PART}=job,!${INSTANCE}`;

/** The name of an instance's object: `zill-k3x9m2pa`, `zill-k3x9m2pa-odoo`. */
export const nameOf = (instanceId: string, part?: string) =>
  ['zill', instanceId, part].filter(Boolean).join('-');

const kubernetes = (
  apiVersion: string,
  kind: string,
  name: string,
): ObjectRef => ({ apiVersion, kind, name });
export const refs = (id: string) => ({
  volume: kubernetes('v1', 'PersistentVolumeClaim', nameOf(id)),
  role: kubernetes('postgresql.cnpg.io/v1', 'DatabaseRole', nameOf(id)),
  odoo: kubernetes('apps/v1', 'Deployment', nameOf(id, 'odoo')),
  nginx: kubernetes('apps/v1', 'Deployment', nameOf(id, 'nginx')),
  password: kubernetes('v1', 'Secret', nameOf(id, 'password')),
  mail: kubernetes('networking.k8s.io/v1', 'NetworkPolicy', nameOf(id, 'mail')),
  mailGuard: kubernetes('v1', 'ConfigMap', nameOf(id, GUARD)),
});

/** The database a run fills beside the one in use: `zill_k3x9m2pa_1f0c2a9b`. */
export const newDatabaseName = (instanceId: string, runId: string) =>
  `${roleName(instanceId)}_${runId.slice(0, 8)}`;
/** Whether Zillsh gives this instance's databases such a name. */
export const isDatabaseOf = (instanceId: string, database: string) =>
  new RegExp(`^${roleName(instanceId)}(_[0-9a-f]{8})?$`).test(database);
/**
 * The object of a database, named after it. It is made before the database's
 * filestore and deleted after it, so what a run left is always found by it.
 */
export const databaseRef = (database: string): ObjectRef =>
  kubernetes(
    'postgresql.cnpg.io/v1',
    'Database',
    database.replaceAll('_', '-'),
  );

/**
 * The Secret of a domain's certificate, and its Certificate, which
 * cert-manager names after it. A hash: a domain may be longer than a name.
 */
export const tlsNameOf = (instanceId: string, domain: string) =>
  nameOf(
    instanceId,
    `tls-${createHash('sha256').update(domain).digest('hex').slice(0, 16)}`,
  );

/** The part of an instance that its pods depend on. */
export interface PodsOf {
  id: string;
  mail: Mail;
  release: { name: string; arch: string };
}

/**
 * What becomes of the mail of the pods a Deployment of Odoo makes. By the
 * pods themselves, not by the record, which a run may not have followed yet.
 */
export function mailOf({ spec }: V1Deployment): Mail {
  const { metadata, spec: pod } = spec!.template;
  if (pod?.volumes?.some(({ name }) => name === GUARD)) return 'blocked';
  return metadata?.labels?.[MAIL] === 'caught' ? 'caught' : 'sent';
}

const secretVolume = (name: string, secretName: string): V1Volume => ({
  name,
  secret: { secretName },
});
const mount = (name: string, mountPath: string, readOnly = true) => ({
  name,
  mountPath,
  readOnly,
});
const onVolume = (subPath: string, readOnly: boolean) => ({
  ...mount('volume', `/${subPath}`, readOnly),
  subPath,
});

export class InstanceObjects {
  constructor(
    private readonly config: ClusterConfig,
    private readonly instanceId: string,
    private readonly runId: string,
  ) {}

  metadata(part?: string, name = nameOf(this.instanceId, part)) {
    return {
      name,
      labels: {
        ...MANAGED,
        ...(this.instanceId && { [INSTANCE]: this.instanceId }),
        [RUN]: this.runId,
        ...(part && { [PART]: part }),
      },
    };
  }

  private get guard() {
    return nameOf(this.instanceId, GUARD);
  }

  /** Names a run's own objects: `zill-k3x9m2pa-build-1f0c2a9b`. */
  private ofRun = (what: string) =>
    nameOf(this.instanceId, `${what}-${this.runId.slice(0, 8)}`);

  volume(gb: number): KubernetesObject {
    return {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: this.metadata(),
      spec: {
        accessModes: ['ReadWriteMany'],
        storageClassName: this.config.storageClass,
        resources: { requests: { storage: `${gb}Gi` } },
      },
    } as KubernetesObject;
  }

  role(): KubernetesObject {
    return {
      apiVersion: 'postgresql.cnpg.io/v1',
      kind: 'DatabaseRole',
      metadata: this.metadata(),
      spec: {
        cluster: { name: this.config.postgres },
        name: roleName(this.instanceId),
        login: true,
        password: { mode: 'generate' },
        databaseRoleReclaimPolicy: 'delete',
      },
    } as KubernetesObject;
  }

  /** CloudNativePG lets nobody but its owner connect to it. */
  database(name: string): KubernetesObject {
    return {
      apiVersion: 'postgresql.cnpg.io/v1',
      kind: 'Database',
      metadata: this.metadata(undefined, databaseRef(name).name),
      spec: {
        cluster: { name: this.config.postgres },
        name,
        owner: roleName(this.instanceId),
        ensure: 'present',
        template: 'template0',
        encoding: 'UTF8',
        // Sorts by code point, as Odoo's own databases do, and knows the case
        // of every letter, which this Postgres's default locale, C, does not.
        localeProvider: 'builtin',
        builtinLocale: 'C.UTF-8',
        databaseReclaimPolicy: 'delete',
      },
    } as KubernetesObject;
  }

  /**
   * Nothing reaches the instance's pods, but Nginx anybody, and Odoo its own
   * Nginx. Off production, its pods also reach no mail server (`noMail`).
   */
  policies(): KubernetesObject[] {
    const policy = (part: string | undefined, spec: object) =>
      ({
        apiVersion: 'networking.k8s.io/v1',
        kind: 'NetworkPolicy',
        metadata: this.metadata(part),
        spec,
      }) as KubernetesObject;
    const pods = (part?: string) => ({
      matchLabels: {
        [INSTANCE]: this.instanceId,
        ...(part && { [PART]: part }),
      },
    });
    const tcp = (port: number) => ({ protocol: 'TCP', port });
    return [
      policy(undefined, { podSelector: pods(), policyTypes: ['Ingress'] }),
      policy('odoo', {
        podSelector: pods('odoo'),
        policyTypes: ['Ingress'],
        ingress: [
          {
            // The client's name for `from`. With `from` it sends none, and
            // then everything may come in.
            _from: [{ podSelector: pods('nginx') }],
            ports: [tcp(HTTP_PORT), tcp(GEVENT_PORT)],
          },
        ],
      }),
      policy('nginx', {
        podSelector: pods('nginx'),
        policyTypes: ['Ingress'],
        ingress: [{ ports: [tcp(SITE_PORT)] }],
      }),
    ];
  }

  /** Every port but those of mail, 25, 465, 587, 1025 and 2525; of these, the mail catcher's own. */
  noMail(): KubernetesObject {
    const ports = [
      [1, 24],
      [26, 464],
      [466, 586],
      [588, 1024],
      [1026, 2524],
      [2526, 65535],
    ].map(([port, endPort]) => ({ protocol: 'TCP', port, endPort }));
    return {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'NetworkPolicy',
      metadata: { ...this.metadata(), name: nameOf(this.instanceId, 'mail') },
      spec: {
        podSelector: { matchLabels: { [INSTANCE]: this.instanceId } },
        policyTypes: ['Egress'],
        egress: [
          { ports: [...ports, { protocol: 'UDP', port: 1, endPort: 65535 }] },
          {
            to: [{ podSelector: { matchLabels: CATCHER.labels } }],
            ports: [{ protocol: 'TCP', port: CATCHER.port }],
          },
        ],
      },
    } as KubernetesObject;
  }

  mailGuard(): KubernetesObject {
    return this.configMap(this.guard, undefined, {
      'sitecustomize.py': MAIL_GUARD,
    });
  }

  private configMap(
    name: string,
    part: string | undefined,
    data: Record<string, string>,
  ) {
    return {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: this.metadata(part, name),
      data,
    } as KubernetesObject;
  }

  private secret(name: string, part: string, stringData: object) {
    return {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: this.metadata(part, name),
      type: 'Opaque',
      stringData,
    } as KubernetesObject;
  }

  /**
   * A Job of this run and what its pod reads. It ends by itself, and takes
   * those with it, if Zillsh doesn't come back to delete it.
   */
  private job(what: string, spec: Plain<V1PodSpec>, seconds: number): V1Job {
    return {
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: this.metadata('job', this.ofRun(what)),
      spec: {
        backoffLimit: 0,
        activeDeadlineSeconds: seconds,
        ttlSecondsAfterFinished: 600,
        template: {
          metadata: { labels: this.metadata('job').labels },
          spec: { ...spec, restartPolicy: 'Never' } as V1PodSpec,
        },
      },
    };
  }

  /**
   * Builds a release. Only `fetch`, which runs none of the instance's code,
   * sees the deploy keys (decision 0017, point 14).
   */
  build(
    input: { fetch: object; build: object },
    keys: Record<string, string>,
    env: Record<string, string>,
    seconds: number,
  ): { job: V1Job; reads: KubernetesObject[] } {
    const name = this.ofRun('build');
    const container = (
      of: string,
      volumeMounts: V1Container['volumeMounts'],
    ) => ({
      ...this.container(of, [`/opt/zillsh/bin/${of}`]),
      volumeMounts: [
        { name: 'release', mountPath: '/release' },
        mount('input', '/run/zillsh/input'),
        ...volumeMounts!,
      ],
    });
    return {
      job: this.job(
        'build',
        restrictedPod(
          [
            {
              ...container('build', [onVolume('releases', false)]),
              env: Object.entries(env).map(([key, value]) => ({
                name: key,
                value,
              })),
            },
          ],
          [
            { name: 'release', emptyDir: {} },
            this.volumeOfPod(),
            { name: 'input', configMap: { name } },
            secretVolume('keys', name),
          ],
          {
            init: [
              this.folders(),
              container('fetch', [mount('keys', '/run/zillsh/keys')]),
            ],
            memoryTmp: ['fetch'],
          },
        ),
        seconds,
      ),
      reads: [
        this.configMap(name, 'job', {
          'fetch.json': JSON.stringify(input.fetch),
          'build.json': JSON.stringify(input.build),
        }),
        this.secret(name, 'job', keys),
      ],
    };
  }

  /** Fills the new database, or upgrades modules, while Odoo is stopped. */
  databaseJob(
    of: PodsOf,
    input: object,
    adminPassword: string | null,
    seconds: number,
  ): { job: V1Job; reads: KubernetesObject[] } {
    const name = this.ofRun('database');
    const pod = this.odooPod(of, {
      ...this.odooContainer(of, 'database', ['/opt/zillsh/bin/database']),
    });
    const [container] = pod.containers;
    container.volumeMounts!.push(
      mount('input', '/run/zillsh/input'),
      ...(adminPassword === null ? [] : [mount('admin', '/run/zillsh/admin')]),
    );
    pod.volumes!.push(
      { name: 'input', configMap: { name } },
      ...(adminPassword === null ? [] : [secretVolume('admin', name)]),
    );
    return {
      job: this.job('database', pod, seconds),
      reads: [
        this.configMap(name, 'job', {
          'database.json': JSON.stringify(input),
        }),
        ...(adminPassword === null
          ? []
          : [this.secret(name, 'job', { password: adminPassword })]),
      ],
    };
  }

  /**
   * A step of Zillsh's own on the instance's data, by its script's name. None
   * runs the instance's code (runtime-image.md), so `storage`, with a backup
   * storage's credentials, is safe with them: in a Secret that only this step
   * mounts. `source`: the instance to copy, whose data is only read.
   */
  dataJob(
    step: 'backup' | 'restore' | 'copy' | 'delete-filestores',
    input: object,
    { storage, source }: { storage?: object; source?: string },
    seconds: number,
  ) {
    const fills = step === 'restore' || step === 'copy';
    const password = (name: string, instanceId: string) => ({
      name,
      valueFrom: {
        secretKeyRef: { name: nameOf(instanceId, 'password'), key: 'password' },
      },
    });
    return this.scriptJob(step, input, storage, seconds, {
      env:
        step === 'delete-filestores'
          ? []
          : [
              { name: 'PGHOST', value: `${this.config.postgres}-rw` },
              { name: 'PGUSER', value: roleName(this.instanceId) },
              password('PGPASSWORD', this.instanceId),
              ...(source
                ? [
                    { name: 'ZILL_SOURCE_USER', value: roleName(source) },
                    password('ZILL_SOURCE_PASSWORD', source),
                  ]
                : []),
            ],
      volumeMounts: [
        onVolume('data', step === 'backup'),
        ...(source ? [{ ...mount('source', '/source'), subPath: 'data' }] : []),
      ],
      volumes: [
        this.volumeOfPod(),
        ...(source
          ? [
              {
                name: 'source',
                persistentVolumeClaim: {
                  claimName: nameOf(source),
                  readOnly: true,
                },
              },
            ]
          : []),
      ],
      // A new instance's volume has no folders yet.
      init: fills ? [this.folders()] : [],
    });
  }

  /** Builds Odoo's zip of a backup, in its storage: of no instance, and with no volume. */
  exportJob(input: object, storage: object, seconds: number) {
    return this.scriptJob('export', input, storage, seconds, {});
  }

  /** A Job of one of the runtime image's scripts, with what it reads. */
  private scriptJob(
    script: string,
    input: object,
    storage: object | undefined,
    seconds: number,
    {
      env = [],
      volumeMounts = [],
      volumes = [],
      init = [],
    }: {
      env?: V1Container['env'];
      volumeMounts?: V1Container['volumeMounts'];
      volumes?: V1Volume[];
      init?: Plain<V1Container>[];
    },
  ): { job: V1Job; reads: KubernetesObject[] } {
    const name = this.ofRun(script);
    return {
      job: this.job(
        script,
        restrictedPod(
          [
            {
              ...this.container(
                script,
                [`/opt/zillsh/bin/${script}`],
                { cpu: '100m', memory: '256Mi' },
                '512Mi',
              ),
              env,
              volumeMounts: [
                mount('input', '/run/zillsh/input'),
                ...(storage ? [mount('storage', '/run/zillsh/storage')] : []),
                ...volumeMounts,
              ],
            },
          ],
          [
            { name: 'input', configMap: { name } },
            ...(storage ? [secretVolume('storage', name)] : []),
            ...volumes,
          ],
          // rclone's configuration, with the credentials, is a file in /tmp.
          { init, memoryTmp: [script] },
        ),
        seconds,
      ),
      reads: [
        this.configMap(name, 'job', {
          [`${script}.json`]: JSON.stringify(input),
        }),
        ...(storage
          ? [
              this.secret(name, 'job', {
                'storage.json': JSON.stringify(storage),
              }),
            ]
          : []),
      ],
    };
  }

  /** Makes the volume's folders, which Kubernetes would make as root. */
  private folders(): Plain<V1Container> {
    return {
      ...this.container('folders', [
        'mkdir',
        '-p',
        '/volume/data',
        '/volume/releases',
      ]),
      volumeMounts: [mount('volume', '/volume', false)],
    };
  }

  /**
   * odoo.conf, one for each run: a pod that starts never gets another run's,
   * and the previous one is still there to go back to.
   */
  odooConf(conf: OdooConf): KubernetesObject {
    return this.secret(this.ofRun('odoo'), 'odoo', { 'odoo.conf': conf.text });
  }

  /** Names Odoo's pods for Nginx: those that are ready. */
  odooService(): KubernetesObject {
    return this.service('odoo', {
      clusterIP: 'None',
      ports: [
        { name: 'http', port: HTTP_PORT },
        { name: 'websocket', port: GEVENT_PORT },
      ],
    });
  }

  /** Odoo: one pod until M34. A new one is ready before the old one stops. */
  odoo(of: PodsOf, conf: OdooConf, replicas: number): KubernetesObject {
    const pod = this.odooPod(of, {
      ...this.odooContainer(of, 'odoo', ['/opt/zillsh/bin/run']),
      ports: [{ containerPort: HTTP_PORT }, { containerPort: GEVENT_PORT }],
      // Its first page loads every module: longer than Zillsh waits for it.
      startupProbe: {
        httpGet: { path: '/web/login', port: HTTP_PORT },
        periodSeconds: 2,
        timeoutSeconds: 60,
        failureThreshold: 300,
      },
      readinessProbe: {
        httpGet: {
          path: '/web/health',
          port: conf.prefork ? GEVENT_PORT : HTTP_PORT,
        },
        periodSeconds: 5,
        timeoutSeconds: 5,
      },
      // It answers until the DNS (5 s) and Nginx (2 s) have forgotten it, so a
      // restart loses no request.
      lifecycle: { preStop: { sleep: { seconds: 8 } } },
    });
    return this.deployment(
      'odoo',
      // 30 s for Odoo to end its requests, after those 8.
      { ...pod, terminationGracePeriodSeconds: 38 },
      {
        replicas,
        // Nginx knows the new pod by then.
        minReadySeconds: 10,
        labels: {
          [RUN]: this.runId,
          // Without it, a pod that sends and one whose mail is caught would look
          // the same to Kubernetes, and one could stay in the other's place.
          ...(of.mail === 'caught' && { [MAIL]: of.mail }),
        },
      },
    );
  }

  private odooPod(of: PodsOf, container: Plain<V1Container>): Plain<V1PodSpec> {
    return {
      ...restrictedPod(
        [container],
        [
          { name: 'release', emptyDir: {} },
          this.volumeOfPod(),
          secretVolume('odoo-conf', this.ofRun('odoo')),
          ...(of.mail === 'blocked'
            ? [{ name: GUARD, configMap: { name: this.guard } }]
            : []),
        ],
        {
          init: [
            {
              ...this.container('unpack', ['/opt/zillsh/bin/unpack']),
              env: [{ name: 'ZILL_RELEASE', value: of.release.name }],
              volumeMounts: [
                mount('release', '/release', false),
                onVolume('releases', true),
              ],
            },
          ],
        },
      ),
      nodeSelector: { 'kubernetes.io/arch': of.release.arch },
    };
  }

  /** A container that runs Odoo's code: its database's password is in its environment, from a Secret. */
  private odooContainer(
    of: PodsOf,
    name: string,
    command: string[],
  ): Plain<V1Container> {
    return {
      ...this.container(name, command, { cpu: '100m', memory: '512Mi' }),
      env: [
        {
          name: 'PGPASSWORD',
          valueFrom: {
            secretKeyRef: {
              name: nameOf(this.instanceId, 'password'),
              key: 'password',
            },
          },
        },
        ...(of.mail === 'blocked'
          ? [{ name: 'PYTHONPATH', value: '/run/zillsh/mail-guard' }]
          : []),
      ],
      volumeMounts: [
        mount('release', '/release'),
        onVolume('data', false),
        mount('odoo-conf', '/run/zillsh/odoo'),
        ...(of.mail === 'blocked'
          ? [mount(GUARD, '/run/zillsh/mail-guard')]
          : []),
      ],
    };
  }

  private container(
    name: string,
    command: string[],
    requests: Record<string, string> = { cpu: '100m', memory: '256Mi' },
    memory = MEMORY,
  ): Plain<V1Container> {
    return {
      name,
      image: this.config.runtimeImage,
      command,
      resources: { requests, limits: { memory } },
    };
  }

  private volumeOfPod(): V1Volume {
    return {
      name: 'volume',
      persistentVolumeClaim: { claimName: nameOf(this.instanceId) },
    };
  }

  /**
   * Sends the domains to Nginx. For each name in `certificates`, an entry of
   * its own asks cert-manager for one, so that one that fails holds up no
   * other. Until it is there, the controller still answers over HTTP.
   */
  ingress(domains: string[], certificates: string[]): KubernetesObject {
    return {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'Ingress',
      metadata: {
        ...this.metadata(),
        annotations: this.config.ingressAnnotations,
      },
      spec: {
        ...(this.config.ingressClass && {
          ingressClassName: this.config.ingressClass,
        }),
        ...(certificates.length && {
          tls: certificates.map((name) => ({
            hosts: [name],
            secretName: tlsNameOf(this.instanceId, name),
          })),
        }),
        rules: domains.map((host) => ({
          host,
          http: {
            paths: [
              {
                path: '/',
                pathType: 'Prefix',
                backend: {
                  service: {
                    name: nameOf(this.instanceId, 'nginx'),
                    port: { number: 80 },
                  },
                },
              },
            ],
          },
        })),
      },
    } as KubernetesObject;
  }

  /** Nginx's pods and their site: the main domain first. */
  site(
    domains: SiteDomain[],
    { prefork, stopped }: { prefork: boolean; stopped: boolean },
  ) {
    const text = nginxSite(this.instanceId, {
      domains,
      odooHost: `${nameOf(this.instanceId, 'odoo')}.${this.config.namespace}.svc.cluster.local`,
      prefork,
      stopped,
    });
    // Named by what it holds: only a new site starts new pods.
    const name = nameOf(
      this.instanceId,
      `nginx-${createHash('sha256').update(text).digest('hex').slice(0, 8)}`,
    );
    const pod: Plain<V1PodSpec> = {
      ...restrictedPod(
        [
          {
            ...this.container(
              'nginx',
              ['/opt/zillsh/bin/nginx'],
              { cpu: '20m', memory: '32Mi' },
              '256Mi',
            ),
            ports: [{ containerPort: SITE_PORT }],
            // Until the Ingress controller has noticed that this pod goes.
            lifecycle: { preStop: { sleep: { seconds: 5 } } },
            readinessProbe: {
              httpGet: { path: '/.well-known/zillsh-check', port: SITE_PORT },
              periodSeconds: 2,
            },
            volumeMounts: [mount('site', '/etc/nginx/conf.d')],
          },
        ],
        [{ name: 'site', configMap: { name } }],
      ),
      affinity: {
        podAntiAffinity: {
          preferredDuringSchedulingIgnoredDuringExecution: [
            {
              weight: 100,
              podAffinityTerm: {
                topologyKey: 'kubernetes.io/hostname',
                labelSelector: {
                  matchLabels: {
                    [INSTANCE]: this.instanceId,
                    [PART]: 'nginx',
                  },
                },
              },
            },
          ],
        },
      },
    };
    return {
      configMap: name,
      objects: [
        this.configMap(name, 'nginx', { 'instance.conf': text }),
        this.service('nginx', {
          ports: [{ name: 'http', port: 80, targetPort: SITE_PORT }],
        }),
        this.deployment('nginx', pod, { replicas: 2, labels: {} }),
      ],
    };
  }

  private service(part: string, spec: object): KubernetesObject {
    return {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: this.metadata(part),
      spec: {
        ...spec,
        selector: { [INSTANCE]: this.instanceId, [PART]: part },
      },
    } as KubernetesObject;
  }

  private deployment(
    part: string,
    pod: Plain<V1PodSpec>,
    {
      replicas,
      minReadySeconds,
      labels,
    }: {
      replicas: number;
      minReadySeconds?: number;
      labels: Record<string, string>;
    },
  ): KubernetesObject {
    const selector = { [INSTANCE]: this.instanceId, [PART]: part };
    const gone = (key: string) => ({
      key,
      operator: 'Exists',
      effect: 'NoExecute',
      tolerationSeconds: GONE_NODE_S,
    });
    return {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: this.metadata(part),
      spec: {
        replicas,
        ...(minReadySeconds && { minReadySeconds }),
        revisionHistoryLimit: 1,
        strategy: {
          type: 'RollingUpdate',
          rollingUpdate: { maxUnavailable: 0, maxSurge: 1 },
        },
        selector: { matchLabels: selector },
        template: {
          metadata: { labels: { ...MANAGED, ...selector, ...labels } },
          spec: {
            ...pod,
            tolerations: [
              gone('node.kubernetes.io/not-ready'),
              gone('node.kubernetes.io/unreachable'),
            ],
          },
        },
      },
    } as KubernetesObject;
  }
}
