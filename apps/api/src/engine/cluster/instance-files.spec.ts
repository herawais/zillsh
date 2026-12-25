import { ObjectSerializer } from '@kubernetes/client-node/dist/serializer.js';
import type {
  KubernetesObject,
  V1Deployment,
  V1NetworkPolicy,
} from '@kubernetes/client-node';
import type { ClusterConfig } from '../../config/config.js';
import { type ClusterConnection, LOG_LIMIT } from './cluster-client.js';
import { confSecrets } from './cluster-instances.js';
import { type Mail, nginxSite, odooConf } from './instance-files.js';
import {
  databaseRef,
  InstanceObjects,
  isDatabaseOf,
  mailOf,
  newDatabaseName,
  tlsNameOf,
} from './instance-objects.js';
import { ContainerLog } from './pods.js';

const conf = (
  own: string,
  mail: Mail = 'caught',
  odooVersion: '17.0' | '19.0' = '17.0',
) =>
  odooConf('k3x9m2pa', {
    odooVersion,
    databaseHost: 'postgres-rw',
    database: 'zill_k3x9m2pa_1f0c2a9b',
    mail,
    loginKey: 'THE-PUBLIC-KEY=',
    own,
  });

describe('odoo.conf in a cluster', () => {
  it('holds each key once: workers in Zillsh’s place, the other lines after', () => {
    const { text, managed, prefork } = conf(
      '; mine\nworkers = 2\nlimit_time_cpu = 60\n',
    );
    expect(prefork).toBe(true);
    expect(text.match(/^workers/gm)).toHaveLength(1);
    expect(text).toMatch(
      /^workers = 2$[\s\S]*^; From the instance's configuration in Zillsh\.\n; mine\nlimit_time_cpu = 60\n$/m,
    );
    expect(text).not.toMatch(/addons_path|db_password/);
    // The dashboard shows these lines, then the instance's own.
    expect(managed).not.toMatch(/^workers/m);
    expect(managed).toContain('admin_passwd = ********');
  });

  it('hands mail to the catcher as its own user, off production only', () => {
    expect(conf('').managed).toMatch(
      /^smtp_server = zillsh-mailpit\nsmtp_port = 1025\nsmtp_user = zill_k3x9m2pa$/m,
    );
    for (const mail of ['sent', 'blocked'] as const)
      expect(conf('', mail).text).not.toMatch(/^smtp_/m);
    // Its own lines, in Production, are there once.
    expect(
      conf('smtp_server = a.test\n', 'sent').text.match(/^smtp_server/gm),
    ).toHaveLength(1);
  });

  it('has the login lines, and zillsh_login beside its own server-wide modules', () => {
    const modules = (text: string) =>
      [...text.matchAll(/^server_wide_modules = (.*)$/gm)].map(([, m]) => m);
    for (const mail of ['sent', 'caught', 'blocked'] as const)
      expect(conf('', mail).managed).toMatch(
        /^server_wide_modules = base,web,zillsh_login\nzillsh_login_public_key = THE-PUBLIC-KEY=\nzillsh_instance_id = k3x9m2pa$/m,
      );
    expect(modules(conf('', 'caught', '19.0').text)).toEqual([
      'base,rpc,web,zillsh_login',
    ]);
    const own = conf('server_wide_modules = web , base,queue_job\n');
    expect(modules(own.text)).toEqual(['web,base,queue_job,zillsh_login']);
    // The dashboard shows the instance's own line below these.
    expect(modules(own.managed)).toEqual([]);
  });

  it('names the database it is given, and the one role', () => {
    expect(conf('').managed).toMatch(
      /^db_user = zill_k3x9m2pa\ndb_name = zill_k3x9m2pa_1f0c2a9b\ndbfilter = \^zill_k3x9m2pa_1f0c2a9b\$$/m,
    );
  });

  it('runs threaded with no text, or with workers that are no number', () => {
    expect(conf('').prefork).toBe(false);
    expect(conf('').text).toMatch(/^workers = 0$/m);
    expect(conf('').text).not.toContain('From the instance');
    expect(conf('workers = abc\n').prefork).toBe(false);
  });

  it('knows the values to keep out of a log', () => {
    expect(
      confSecrets(
        'smtp_password = a=b c\n; password = no value of ours\nworkers = 2000\napi_key = xyzw\n',
      ),
    ).toEqual(expect.arrayContaining(['a=b c', 'xyzw']));
    expect(confSecrets('workers = 2000\n')).toEqual([]);
  });
});

const domain = (
  name: string,
  { https = false, redirectTo = null as string | null } = {},
) => ({ name, https, redirectTo });

describe('the site', () => {
  const site = (
    prefork: boolean,
    stopped = false,
    domains = [domain('shop.zill.test')],
  ) =>
    nginxSite('k3x9m2pa', {
      domains,
      odooHost: 'zill-k3x9m2pa-odoo.odoo.svc.cluster.local',
      prefork,
      stopped,
    });
  /** The part of one domain. */
  const of = (text: string, name: string) =>
    text.split('\nserver {').find((s) => s.includes(`server_name ${name};`))!;

  it('sends websockets to the second port only with prefork', () => {
    expect(site(false)).not.toContain(':8072');
    expect(site(true)).toMatch(/upstream websocket \{[^}]*:8072 resolve;/);
    expect(site(true)).toContain('proxy_pass http://websocket;');
  });

  it("keeps a login link's token out of every log", () => {
    for (const stopped of [false, true])
      for (const https of [false, true])
        for (const redirectTo of [null, 'https://shop.zill.test']) {
          const text = site(false, stopped, [
            domain('a.zill.test', { https, redirectTo }),
          ]);
          const [, location] =
            /location = \/zillsh\/login \{\n([\s\S]*?)\n    \}/.exec(text)!;
          expect(location).toMatch(/^ {8}access_log off;/);
          expect(location.includes('return 301 https://$host')).toBe(https);
          if (location.includes('proxy_pass'))
            expect(location).toContain('error_log /dev/null emerg;');
          if (stopped) {
            expect(location).toContain('error_page 503 @zillsh_login_stopped;');
            expect(text).toMatch(
              /location @zillsh_login_stopped \{\n {8}access_log off;/,
            );
          }
        }
  });

  it('answers the check, and nothing else of Odoo, while stopped', () => {
    expect(site(false, true)).not.toContain('proxy_pass');
    expect(site(false, true)).toContain('return 503');
    expect(site(false, true)).toContain('return 200 "k3x9m2pa"');
  });

  it('gives each domain its rules: HTTPS once it has a certificate, and its redirect', () => {
    const domains = [
      domain('shop.zill.test', { https: true }),
      domain('plain.zill.test'),
      domain('www.zill.test', {
        https: true,
        redirectTo: 'https://shop.zill.test',
      }),
      domain('old.zill.test', { redirectTo: 'https://shop.zill.test' }),
    ];
    const toHttps = 'return 301 https://$host$request_uri;';
    const toMain = 'return 301 https://shop.zill.test$request_uri;';
    const text = site(false, false, domains);
    const rules = (name: string, whole = text) =>
      [toHttps, toMain, 'proxy_pass', 'return 503'].map((rule) =>
        of(whole, name).includes(rule),
      );
    expect(rules('shop.zill.test')).toEqual([true, false, true, false]);
    expect(rules('plain.zill.test')).toEqual([false, false, true, false]);
    expect(rules('www.zill.test')).toEqual([true, true, false, false]);
    expect(rules('old.zill.test')).toEqual([false, true, false, false]);
    // The page takes the place of Odoo and of the redirect, not of HTTPS.
    const stopped = site(false, true, domains);
    expect(rules('www.zill.test', stopped)).toEqual([true, false, false, true]);
    expect(rules('old.zill.test', stopped)).toEqual([
      false,
      false,
      false,
      true,
    ]);
    // The check comes before any of them.
    for (const { name } of domains)
      expect(of(text, name)).toMatch(/zillsh-check \{[^}]*return 200/);
  });
});

describe('an instance’s objects', () => {
  const objects = new InstanceObjects(
    {
      namespace: 'odoo',
      postgres: 'postgres',
      storageClass: 'nfs',
      ingressAnnotations: {},
      runtimeImage: 'zillsh-odoo:1',
    } satisfies ClusterConfig,
    'k3x9m2pa',
    '1f0c2a9b-0000-4000-8000-000000000000',
  );
  const of = (mail: Mail) => ({
    id: 'k3x9m2pa',
    mail,
    release: { name: 'r1', arch: 'arm64' },
  });

  it('loses nothing on its way to Kubernetes', () => {
    const sent = (object: KubernetesObject) =>
      ObjectSerializer.serialize(
        object,
        object.apiVersion!.includes('cnpg')
          ? 'KubernetesObject'
          : `V1${object.kind}`,
      ) as object;
    const built = objects.build({ fetch: {}, build: {} }, { a: 'b' }, {}, 60);
    const filled = objects.databaseJob(of('blocked'), {}, 'c', 60);
    const storage = { zill_storage_kind: 's3' };
    const steps = [
      objects.dataJob('backup', {}, { storage }, 60),
      objects.dataJob('restore', {}, { storage }, 60),
      objects.dataJob('copy', {}, { source: 'a1b2c3d4' }, 60),
      objects.dataJob('delete-filestores', {}, {}, 60),
      objects.exportJob({}, storage, 60),
    ].flatMap(({ job, reads }) => [job, ...reads]);
    const all = [
      ...steps,
      objects.volume(10),
      objects.role(),
      objects.database('zill_k3x9m2pa_1f0c2a9b'),
      ...objects.policies(),
      objects.noMail(),
      objects.mailGuard(),
      built.job,
      ...built.reads,
      filled.job,
      ...filled.reads,
      objects.odooConf(conf('')),
      objects.odooService(),
      objects.odoo(of('blocked'), conf(''), 1),
      ...objects.site([domain('shop.zill.test')], {
        prefork: true,
        stopped: false,
      }).objects,
      objects.ingress(['shop.zill.test'], ['shop.zill.test']),
    ];
    // The client leaves out what it doesn't know, without a word.
    for (const object of all)
      expect(JSON.parse(JSON.stringify(sent(object)))).toEqual(
        JSON.parse(JSON.stringify(object).replaceAll('"_from":', '"from":')),
      );
    const policies = JSON.stringify(objects.policies().map(sent));
    expect(policies).toContain('"from":[{"podSelector"');
  });

  it('asks for one certificate per domain, in Secrets with names of their own', () => {
    const long = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.zill.test`;
    const names = ['a-b.zill.test', 'a.b.zill.test', long, `x${long.slice(1)}`];
    const { spec } = objects.ingress(names, names.slice(1)) as unknown as {
      spec: {
        rules: { host: string }[];
        tls: { hosts: string[]; secretName: string }[];
      };
    };
    expect(spec.rules.map(({ host }) => host)).toEqual(names);
    expect(spec.tls.map(({ hosts }) => hosts)).toEqual(
      names.slice(1).map((name) => [name]),
    );
    const secrets = names.map((name) => tlsNameOf('k3x9m2pa', name));
    expect(spec.tls.map((t) => t.secretName)).toEqual(secrets.slice(1));
    expect(new Set(secrets).size).toBe(4);
    for (const name of secrets)
      expect(name).toMatch(/^zill-k3x9m2pa-tls-[0-9a-f]{16}$/);
    expect(objects.ingress(names, [])).not.toHaveProperty('spec.tls');
  });

  it('shows the deploy keys to the fetch step alone, and to no pod’s spec', () => {
    const { job, reads } = objects.build(
      { fetch: {}, build: {} },
      {
        r4n8q2xd: 'THE-KEY',
        'r4n8q2xd.submodules': '[{"deploy_key":"THE-KEY"}]',
      },
      {},
      60,
    );
    const spec = job.spec!.template.spec!;
    const mounting = [...spec.initContainers!, ...spec.containers].filter((c) =>
      c.volumeMounts!.some(({ name }) => name === 'keys'),
    );
    expect(mounting.map(({ name }) => name)).toEqual(['fetch']);
    expect(JSON.stringify(job)).not.toContain('THE-KEY');
    expect(
      reads.filter((read) => JSON.stringify(read).includes('THE-KEY')),
    ).toMatchObject([{ kind: 'Secret' }]);
  });

  it('gives a new admin password through a Secret alone', () => {
    const { job, reads } = objects.databaseJob(
      of('sent'),
      {},
      'THE-PASSWORD',
      60,
    );
    expect(JSON.stringify(job)).not.toContain('THE-PASSWORD');
    expect(
      reads.filter((read) => JSON.stringify(read).includes('THE-PASSWORD')),
    ).toMatchObject([{ kind: 'Secret' }]);
  });

  it('gives a storage’s credentials to its own step, through a Secret alone', () => {
    for (const { job, reads } of [
      objects.dataJob('backup', {}, { storage: { key: 'THE-KEY' } }, 60),
      objects.dataJob('restore', {}, { storage: { key: 'THE-KEY' } }, 60),
      objects.exportJob({}, { key: 'THE-KEY' }, 60),
    ]) {
      expect(JSON.stringify(job)).not.toContain('THE-KEY');
      const [secret, ...more] = reads.filter((read) =>
        JSON.stringify(read).includes('THE-KEY'),
      );
      expect(more).toEqual([]);
      expect(secret).toMatchObject({ kind: 'Secret' });
      const spec = job.spec!.template.spec!;
      expect(
        [...(spec.initContainers ?? []), ...spec.containers]
          .filter((c) => c.volumeMounts!.some((m) => m.name === 'storage'))
          .map(({ name }) => name),
      ).toEqual([spec.containers[0].name]);
      expect(spec.volumes).toContainEqual({
        name: expect.stringMatching(/^tmp-/) as unknown,
        emptyDir: expect.objectContaining({ medium: 'Memory' }) as unknown,
      });
    }
  });

  it('only reads the data it backs up, and the instance it copies', () => {
    const mounts = (step: ReturnType<typeof objects.dataJob>) =>
      Object.fromEntries(
        step.job.spec!.template.spec!.containers[0].volumeMounts!.map((m) => [
          m.mountPath,
          m.readOnly,
        ]),
      );
    expect(mounts(objects.dataJob('backup', {}, {}, 60))['/data']).toBe(true);
    const copy = objects.dataJob('copy', {}, { source: 'a1b2c3d4' }, 60);
    expect(mounts(copy)).toMatchObject({ '/data': false, '/source': true });
    expect(copy.job.spec!.template.spec!.volumes).toContainEqual({
      name: 'source',
      persistentVolumeClaim: { claimName: 'zill-a1b2c3d4', readOnly: true },
    });
    // The source's password stays in its own Secret.
    expect(copy.reads.map(({ kind }) => kind)).toEqual(['ConfigMap']);
  });

  it('knows its databases by their names, and nobody else’s', () => {
    const run = '1f0c2a9b-0000-4000-8000-000000000000';
    const name = newDatabaseName('k3x9m2pa', run);
    expect(name).toBe('zill_k3x9m2pa_1f0c2a9b');
    expect(databaseRef(name).name).toBe('zill-k3x9m2pa-1f0c2a9b');
    for (const ours of ['zill_k3x9m2pa', name])
      expect(isDatabaseOf('k3x9m2pa', ours)).toBe(true);
    for (const other of [
      'zill_a1b2c3d4',
      'zill_k3x9m2pa_copy',
      `${name}0`,
      `x${name}`,
      'zill_k3x9m2pa_removed_20261223',
      'undefined',
    ])
      expect(isDatabaseOf('k3x9m2pa', other)).toBe(false);
  });

  it('tells pods apart by what becomes of their mail', () => {
    const odoo = (mail: Mail) => objects.odoo(of(mail), conf('', mail), 1);
    for (const mail of ['sent', 'caught', 'blocked'] as const) {
      expect(mailOf(odoo(mail))).toBe(mail);
      // Python refuses to send only where nothing would catch it.
      const guarded = mail === 'blocked';
      const { job } = objects.databaseJob(of(mail), {}, null, 60);
      for (const object of [odoo(mail), job])
        expect(JSON.stringify(object).includes('mail-guard')).toBe(guarded);
    }
    // Each is a pod of its own, or a switch would leave the old one in place.
    const templates = (['sent', 'caught', 'blocked'] as const).map((mail) =>
      JSON.stringify((odoo(mail) as V1Deployment).spec!.template),
    );
    expect(new Set(templates).size).toBe(3);
  });

  it('closes every port of mail but the catcher’s own', () => {
    const { egress } = (objects.noMail() as V1NetworkPolicy).spec!;
    const open = (port: number, rule: (typeof egress & object)[number]) =>
      rule.ports!.some(
        (p) =>
          p.protocol === 'TCP' &&
          Number(p.port) <= port &&
          port <= (p.endPort ?? Number(p.port)),
      );
    const [anywhere, catcher, ...more] = egress!;
    expect(more).toEqual([]);
    expect(anywhere.to).toBeUndefined();
    for (const port of [25, 465, 587, 1025, 2525])
      expect(open(port, anywhere)).toBe(false);
    for (const port of [1, 24, 26, 80, 443, 1024, 1026, 5432, 2526, 65535])
      expect(open(port, anywhere)).toBe(true);
    expect(catcher).toEqual({
      to: [
        {
          podSelector: {
            matchLabels: {
              'app.kubernetes.io/name': 'zillsh',
              'app.kubernetes.io/component': 'mailpit',
            },
          },
        },
      ],
      ports: [{ protocol: 'TCP', port: 1025 }],
    });
  });
});

describe('a container’s log, read again and again', () => {
  const read = () => {
    const lines: string[] = [];
    return { lines, log: new ContainerLog((line) => lines.push(line)) };
  };

  it('gives each line once, in order, though reads overlap', () => {
    const { lines, log } = read();
    // The second line isn't whole yet.
    expect(
      log.add('2026-12-23T10:00:00.1Z a\n2026-12-23T10:00:00.12Z b', false),
    ).toBe(false);
    log.add(
      '2026-12-23T10:00:00.1Z a\n2026-12-23T10:00:00.12Z bb\n2026-12-23T10:00:00.12Z c\n',
      false,
    );
    log.add('2026-12-23T10:00:00.12Z c\n2026-12-23T10:00:01Z d', true);
    expect(lines).toEqual(['a', 'bb', 'c', 'd']);
  });

  it('keeps the result out of the log, and the last reason', () => {
    const { lines, log } = read();
    log.add(
      '2026-12-23T10:00:00Z ZILLSH-RESULT {"a":1}\n2026-12-23T10:00:01Z ZILLSH-RESULT {"a":2}\n2026-12-23T10:00:02Z Zillsh: no\n',
      true,
    );
    expect(lines).toEqual(['Zillsh: no']);
    expect(log.result).toBe('{"a":2}');
    expect(log.reason).toBe('no');
  });

  it('leaves the rest out past 5 MB', () => {
    const { lines, log } = read();
    const long = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 9; i++)
      log.add(`2026-12-23T10:00:0${i}Z ${long}\n`, false);
    expect(lines).toHaveLength(6);
    expect(lines.at(-1)).toMatch(/prints too much/);
  });

  it('asks for a limited size each time, and still finds the result after a read that was cut', async () => {
    const { lines, log } = read();
    const asked: Record<string, unknown>[] = [];
    // 12 MB of lines, then the result: a read gives the first 10 MB of what it is asked for.
    const filler = `2026-12-23T10:00:00Z ${'x'.repeat(1000)}\n`.repeat(12_000);
    const end = '2026-12-23T10:00:09Z ZILLSH-RESULT {"ok":1}\n';
    const cluster = {
      logs: (_pod: string, options: { lines?: number }) => {
        asked.push(options);
        return Promise.resolve(
          options.lines ? end : (filler + end).slice(0, LOG_LIMIT),
        );
      },
    } as unknown as ClusterConnection;
    await log.read(cluster, 'pod', 'build', false);
    expect(lines.at(-1)).toMatch(/prints too much/);
    expect(log.result).toBeNull();
    const printed = lines.length;
    // From then on only its last lines are read, to its end.
    await log.read(cluster, 'pod', 'build', true);
    expect(asked.map((o) => o.lines)).toEqual([undefined, 20]);
    expect(log.result).toBe('{"ok":1}');
    expect(lines).toHaveLength(printed);

    // Cut on the read that finds it ended: its last lines are read at once.
    const late = read();
    asked.length = 0;
    await late.log.read(cluster, 'pod', 'build', true);
    expect(asked.map((o) => o.lines)).toEqual([undefined, 20]);
    expect(late.log.result).toBe('{"ok":1}');
    expect(late.lines.at(-1)).toMatch(/prints too much/);
  });
});
