import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import type { KubernetesObject } from '@kubernetes/client-node';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { lookup } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { get as getHttp, type IncomingMessage } from 'node:http';
import { get as getHttps } from 'node:https';
import type { TLSSocket } from 'node:tls';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import {
  createTestApp,
  resetDatabase,
  sessionCookie,
} from '../../../test/app.js';
import { SETUP_TOKEN } from '../../../test/test-env.js';
import { type ClusterConfig, loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { DnsResolver } from '../../modules/instances/domain-check.js';
import { ClusterClient } from '../cluster/cluster-client.js';
import { ClusterInstances } from '../cluster/cluster-instances.js';
import {
  InstanceObjects,
  labelsOf,
  nameOf,
  partOf,
  tlsNameOf,
} from '../cluster/instance-objects.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { EngineWorkersModule } from './engine-workers.module.js';
import { InstanceDomains } from './instance-domains.js';
import { StaleRuns } from './stale-runs.js';

// An instance's domains and their certificates on the cluster service, with
// its cert-manager and its own authority (T-136), all on one instance:
//   docker compose -f compose.dev.yml up -d --wait cluster testserver
// Skipped without the cluster. About 10 minutes, 5 of them the creation.
const MINUTE = 60_000;
const config = loadConfig().cluster as ClusterConfig;
const cluster = () => new ClusterClient(config).connect();
const reachable =
  existsSync(config.kubeconfig ?? '') &&
  (await cluster()
    .version()
    .then(
      () => true,
      () => false,
    ));

const MAIN = 'dom.zill.test';
const WWW = 'www.dom.zill.test';
const BAD = 'bad.dom.zill.test';
const LATE = 'late.dom.zill.test';
const REFUSED = 'refused.zill.test';
const LONG = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(40)}.zill.test`;

interface Page {
  status: number;
  location: string | undefined;
  body: string;
  /** The names of the certificate it came with. */
  names: string | undefined;
}

/** A page through the Ingress, by name. */
const page = (
  scheme: 'http' | 'https',
  host: string,
  path = '/web/login',
  headers: Record<string, string> = {},
) =>
  new Promise<Page>((resolve, reject) => {
    const options = {
      host: 'cluster',
      path,
      headers: { Host: host, ...headers },
      timeout: 15_000,
      agent: false as const,
    };
    const answer = (res: IncomingMessage) => {
      const names = (res.socket as Partial<TLSSocket>).getPeerCertificate?.()
        .subjectaltname;
      let body = '';
      res.on('data', (chunk: Buffer) => (body += chunk.toString()));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          location: res.headers.location,
          body,
          names,
        }),
      );
    };
    (scheme === 'http'
      ? getHttp(options, answer)
      : getHttps(
          { ...options, servername: host, rejectUnauthorized: false },
          answer,
        )
    )
      // A websocket that opened.
      .on('upgrade', (res, socket) => {
        socket.destroy();
        resolve({
          status: res.statusCode ?? 0,
          location: undefined,
          body: '',
          names: undefined,
        });
      })
      .on('timeout', function (this: { destroy(e: Error): void }) {
        this.destroy(new Error('timeout'));
      })
      .on('error', reject);
  });

/** Where a name leads in the cluster: `set-servfail`, `clear-servfail`. */
const dns = async (what: string, host: string) =>
  expect(
    (
      await fetch(`http://cluster:8055/${what}`, {
        method: 'POST',
        body: JSON.stringify({ host }),
      })
    ).status,
  ).toBe(200);

interface DomainRow {
  id: string;
  name: string;
  main: boolean;
  certificate: string;
  certificateExpiresAt: string | null;
  certificateError: string | null;
  check: { result: string } | null;
}

describe.runIf(reachable)('domains in the cluster', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let owner: string;
  let teamId: string;
  let id: string;
  const times: Record<string, string> = {};
  /** Another instance's certificate, which nothing here may touch. */
  const foreign = {
    apiVersion: 'v1',
    kind: 'Secret',
    name: tlsNameOf('0ther1d0', MAIN),
  };

  const send = async (
    method: 'post' | 'patch' | 'delete',
    path: string,
    status: number,
    body: object = {},
  ) =>
    (
      await request(ctx.http)
        [method](`/teams/${teamId}/instances${path}`)
        .set('Cookie', owner)
        .send(body)
        .expect(status)
    ).body;
  const domains = async () => {
    const { body } = await request(ctx.http)
      .get(`/teams/${teamId}/instances/${id}/domains`)
      .set('Cookie', owner)
      .expect(200);
    return new Map(
      (body.domains as DomainRow[]).map((domain) => [domain.name, domain]),
    );
  };
  /** Each domain's certificate, as the API has it. */
  const certificates = async () =>
    Object.fromEntries(
      [...(await domains())].map(([name, d]) => [name, d.certificate]),
    );
  const url = async () =>
    (
      await request(ctx.http)
        .get(`/teams/${teamId}/instances/${id}`)
        .set('Cookie', owner)
        .expect(200)
    ).body.url as string;
  /** Waits for a run that should succeed, and notes how long it took. */
  const ended = async (what: string, runId: string) => {
    let row: { status: string; log: string; seconds: string };
    await vi.waitFor(
      async () => {
        [row] = await db.query(
          `SELECT status, log, round(extract(epoch FROM finished_at - started_at)) AS seconds
           FROM runs WHERE id = $1`,
          [runId],
        );
        expect(['success', 'failed']).toContain(row.status);
        // Its bookkeeping comes just after.
        await new Promise((r) => setTimeout(r, 1000));
      },
      { timeout: 12 * MINUTE, interval: 500 },
    );
    expect(row!.status, `${what}\n${row!.log.slice(-4000)}`).toBe('success');
    times[what] = `${row!.seconds} s`;
    return { log: row!.log, seconds: Number(row!.seconds) };
  };
  const apply = async (what: string) =>
    ended(what, (await send('post', `/${id}/domains/apply`, 202)).runId);
  /** Waits for an answer: the Ingress controller notices a change a few seconds later. */
  const answers = async (
    scheme: 'http' | 'https',
    host: string,
    expected: Partial<Page>,
    path?: string,
  ) => {
    let last: Page | undefined;
    await vi.waitFor(
      async () => {
        last = await page(scheme, host, path);
        expect(last).toMatchObject(expected);
      },
      { timeout: 30_000, interval: 500 },
    );
    return last!;
  };
  /** The domain has HTTPS with its own certificate, and HTTP leads there. */
  const secure = async (host: string, expected: Partial<Page>) => {
    await answers('https', host, { names: `DNS:${host}`, ...expected });
    await answers('http', host, {
      status: 301,
      location: `https://${host}/web/login`,
    });
  };
  const odooPods = async () =>
    (await cluster().pods(partOf(id, 'odoo')))
      .filter(({ metadata }) => !metadata?.deletionTimestamp)
      .map(({ metadata }) => metadata!.name);
  /** Counts the changes of Nginx's site. */
  const nginx = async () =>
    (
      await cluster().get({
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        name: nameOf(id, 'nginx'),
      })
    )?.metadata?.generation;
  const certificateOf = (host: string) =>
    cluster().get({
      apiVersion: 'cert-manager.io/v1',
      kind: 'Certificate',
      name: tlsNameOf(id, host),
    });
  /** When cert-manager first saw it: another one after it was taken back. */
  const since = async (host: string) =>
    String((await certificateOf(host))?.metadata?.creationTimestamp);
  const secret = (host: string) =>
    cluster().get({
      apiVersion: 'v1',
      kind: 'Secret',
      name: tlsNameOf(id, host),
    });

  beforeAll(async () => {
    ctx = await createTestApp();
    db = ctx.dataSource;
    const queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await resetDatabase(db);
    await queue.obliterate({ force: true });
    // The API runs in the cluster; this test beside it.
    vi.spyOn(ctx.app.get(DnsResolver), 'resolve').mockImplementation(
      async (host) => {
        expect(host.endsWith('.zill.test')).toBe(true);
        return [(await lookup('cluster')).address];
      },
    );
    workers = await (
      await Test.createTestingModule({
        imports: [
          TypeOrmModule.forRootAsync({
            useFactory: () => databaseOptions(loadConfig().databaseUrl),
          }),
          EngineWorkersModule,
        ],
      }).compile()
    ).init();
    owner = sessionCookie(
      await request(ctx.http).post('/setup').send({
        name: 'Owner',
        email: 'owner@example.test',
        password: 'a long enough password',
        token: SETUP_TOKEN,
      }),
    );
    teamId = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Ops' })
    ).body.id;
    await request(ctx.http)
      .patch(`/teams/${teamId}`)
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
    const [{ id: serverId }] = await db.query(
      `INSERT INTO servers (team_id, name, kind, status) VALUES ($1, 'K8s', 'cluster', 'ready') RETURNING id`,
      [teamId],
    );
    for (const host of [BAD, LATE]) await dns('set-servfail', host);
    await cluster().delete(foreign);
    await cluster().create({
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: {
        name: foreign.name,
        labels: { 'controller.cert-manager.io/fao': 'true' },
      },
      stringData: { note: 'of another instance' },
    } as KubernetesObject);
    const created = await send('post', '', 201, {
      name: 'dom',
      odooVersion: '17.0',
      serverId,
      volumeGb: 5,
    });
    id = created.instance.id;
    await ended('create', created.update.runId);
  }, 15 * MINUTE);

  afterAll(async () => {
    console.log('Domains in the cluster:', times);
    for (const host of [BAD, LATE]) await dns('clear-servfail', host);
    await cluster().delete(foreign);
    await workers?.close();
    await ctx?.app.close();
  });

  it(
    'gives the main domain its certificate with the creation',
    async () => {
      expect(await certificates()).toEqual({ [MAIN]: 'issued' });
      expect(await url()).toBe(`https://${MAIN}`);
      await secure(MAIN, { status: 200 });
      expect((await page('https', MAIN)).body).toContain('name="login"');
      // The check comes before HTTPS, and Check DNS reads it.
      expect(
        await page('http', MAIN, '/.well-known/zillsh-check'),
      ).toMatchObject({ status: 200, body: id });
      // A websocket over HTTPS stays one: Traefik calls its scheme wss.
      const socket = await page('https', MAIN, '/websocket', {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        Origin: `https://${MAIN}`,
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
      });
      expect(socket.status).toBe(101);
    },
    2 * MINUTE,
  );

  it(
    'serves good domains over HTTPS beside bad ones, which stay on HTTP and say why',
    async () => {
      const odoo = await odooPods();
      const added = await send('post', `/${id}/domains`, 201, {
        name: WWW,
        redirect: true,
      });
      await ended('add one that redirects', added.runId);
      await secure(WWW, {
        status: 301,
        location: `https://${MAIN}/web/login`,
      });

      await db.query(
        `INSERT INTO instance_domains (instance_id, name) SELECT $1, unnest($2::text[])`,
        [id, [LONG, BAD, LATE, REFUSED]],
      );
      const run = await apply('four more, three of them bad');
      // It waits for the bad ones for a minute, not for ever.
      expect(run.seconds).toBeLessThan(120);
      const now = await domains();
      expect(await certificates()).toEqual({
        [MAIN]: 'issued',
        [WWW]: 'issued',
        [LONG]: 'issued',
        [BAD]: 'failed',
        [LATE]: 'failed',
        [REFUSED]: 'failed',
      });
      await secure(LONG, { status: 200 });
      const errors = [BAD, LATE, REFUSED].map(
        (host) => now.get(host)!.certificateError!,
      );
      times['what a bad one says'] = errors[0];
      times['what a refused one says'] = errors[2];
      expect(errors[0]).toMatch(/lookup bad\.dom\.zill\.test/);
      expect(errors[1]).toMatch(/lookup late\.dom\.zill\.test/);
      expect(errors[2]).toMatch(/forbidden/);
      for (const error of errors) expect(error).not.toMatch(/[\n\r\t]/);
      for (const host of [BAD, LATE, REFUSED])
        await answers('http', host, { status: 200, location: undefined });
      expect(await odooPods()).toEqual(odoo);

      // Check DNS, and the same from a pod, by the cluster's own DNS.
      const check = await send(
        'post',
        `/${id}/domains/${now.get(WWW)!.id}/check`,
        200,
      );
      expect(check.check).toMatchObject({ result: 'points_here' });
    },
    5 * MINUTE,
  );

  it(
    'tries failed ones again at once when applied again, and those put right get theirs',
    async () => {
      const before = await since(REFUSED);
      const kept = await since(MAIN);
      await dns('clear-servfail', BAD);
      await apply('one put right, applied again');
      expect(await certificates()).toMatchObject({
        [BAD]: 'issued',
        [LATE]: 'failed',
        [REFUSED]: 'failed',
      });
      await secure(BAD, { status: 200 });
      expect((await domains()).get(BAD)!.certificateError).toBeNull();
      // Asked for anew, where cert-manager would have waited an hour.
      expect(await since(REFUSED)).not.toBe(before);
      expect((await certificateOf(REFUSED))!.status).toMatchObject({
        failedIssuanceAttempts: 1,
      });
      expect(await since(MAIN)).toBe(kept);
    },
    5 * MINUTE,
  );

  it(
    'notices one that comes after its run, by itself',
    async () => {
      const begun = Date.now();
      await dns('clear-servfail', LATE);
      await vi.waitFor(
        async () => expect((await certificates())[LATE]).toBe('issued'),
        { timeout: 5 * MINUTE, interval: 1000 },
      );
      times['one that came late, noticed after'] =
        `${Math.round((Date.now() - begun) / 1000)} s`;
      await secure(LATE, { status: 200 });
      const [{ count }] = await db.query(
        `SELECT count(*)::int AS count FROM activities WHERE message = $1`,
        [`HTTPS for ${LATE} queued for dom`],
      );
      expect(count).toBe(1);
      // A refused one asks for no run, however many minutes pass.
      const [{ domains_run_id: last }] = await db.query(
        'SELECT domains_run_id FROM instances WHERE id = $1',
        [id],
      );
      await workers.get(InstanceDomains).noticeIssued();
      expect(
        await db.query('SELECT domains_run_id FROM instances WHERE id = $1', [
          id,
        ]),
      ).toEqual([{ domains_run_id: last }]);
    },
    7 * MINUTE,
  );

  it(
    'reads the expiry daily from cert-manager',
    async () => {
      await db.query(
        `UPDATE instance_domains SET certificate_expires_at = now() WHERE name = $1`,
        [MAIN],
      );
      await workers.get(InstanceDomains).probe();
      expect(
        new Date((await domains()).get(MAIN)!.certificateExpiresAt!),
      ).toEqual(
        new Date((await certificateOf(MAIN))!.status!.notAfter as string),
      );
    },
    MINUTE,
  );

  it(
    'takes another main domain, and forgets removed ones with their keys',
    async () => {
      const now = await domains();
      const changed = await send(
        'patch',
        `/${id}/domains/${now.get(BAD)!.id}`,
        200,
        { main: true },
      );
      await ended('another main domain', changed.runId);
      expect(await url()).toBe(`https://${BAD}`);
      await answers('https', WWW, {
        status: 301,
        location: `https://${BAD}/web/login`,
      });
      await secure(MAIN, { status: 200 });

      expect(await secret(LATE)).not.toBeNull();
      for (const host of [LATE, REFUSED]) {
        const removed = await send(
          'delete',
          `/${id}/domains/${now.get(host)!.id}`,
          200,
        );
        await ended(`remove ${host}`, removed.runId);
        expect(await certificateOf(host)).toBeNull();
        expect(await secret(host)).toBeNull();
        await answers('http', host, { status: 404 });
      }
      for (const host of [MAIN, WWW, BAD, LONG])
        expect(await secret(host)).not.toBeNull();
      expect(await cluster().get(foreign)).not.toBeNull();
    },
    5 * MINUTE,
  );

  it(
    'keeps all of it through a stop, a start, a restart and an interrupted run',
    async () => {
      const hosts = [BAD, MAIN, WWW, LONG];
      const kept = await Promise.all(hosts.map(since));
      const run = async (action: string) =>
        ended(action, (await send('post', `/${id}/${action}`, 202)).runId);
      await run('stop');
      // The page, on every domain, one that redirects too; HTTP still leads to HTTPS.
      for (const host of hosts) await secure(host, { status: 503 });
      // Applied while stopped, it stays stopped.
      await apply('applied while stopped');
      expect(await odooPods()).toEqual([]);
      await secure(BAD, { status: 503 });

      const everything = async () => {
        await secure(BAD, { status: 200 });
        await secure(MAIN, { status: 200 });
        await secure(LONG, { status: 200 });
        await secure(WWW, {
          status: 301,
          location: `https://${BAD}/web/login`,
        });
      };
      await run('start');
      await everything();
      await run('restart');
      await everything();
      expect(await Promise.all(hosts.map(since))).toEqual(kept);
      expect(new Set(Object.values(await certificates()))).toEqual(
        new Set(['issued']),
      );

      // One that ended halfway left a certificate out: at startup it is put back.
      const [{ server_id: serverId }] = await db.query(
        'SELECT server_id FROM instances WHERE id = $1',
        [id],
      );
      const [{ id: interrupted }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status, started_at) VALUES ($1, 'instance_domains', 'running', now()) RETURNING id`,
        [serverId],
      );
      await db.query('UPDATE instances SET domains_run_id = $2 WHERE id = $1', [
        id,
        interrupted,
      ]);
      await cluster().apply(
        new InstanceObjects(config, id, interrupted as string).ingress(
          hosts,
          hosts.slice(1),
        ),
      );
      await vi.waitFor(
        async () => expect(await certificateOf(BAD)).toBeNull(),
        { timeout: 30_000, interval: 500 },
      );
      const site = await nginx();
      await workers.get(StaleRuns).onApplicationBootstrap();
      await vi.waitFor(
        async () => expect(await certificateOf(BAD)).not.toBeNull(),
        { timeout: MINUTE, interval: 500 },
      );
      // Its site never changed: for a moment the pods before would hide that.
      await vi.waitFor(
        () => expect(workers.get(ClusterInstances).recovering.size).toBe(0),
        { timeout: 2 * MINUTE, interval: 500 },
      );
      expect(await nginx()).toBe(site);
      await everything();
    },
    10 * MINUTE,
  );

  it(
    'leaves nothing when the instance is removed',
    async () => {
      const { runId } = await send('delete', `/${id}`, 202);
      await ended('remove', runId);
      const lists = await Promise.all([
        cluster().list('cert-manager.io/v1', 'Certificate', labelsOf(id)),
        cluster().list('networking.k8s.io/v1', 'Ingress', ''),
        cluster().list('v1', 'Secret', ''),
        cluster().list('v1', 'ConfigMap', ''),
        cluster().pods(''),
      ]);
      expect(
        lists
          .flat()
          .map(({ metadata }) => metadata!.name!)
          .filter((name) => name.includes(id) || name.startsWith('cm-acme')),
      ).toEqual([]);
      expect(await cluster().get(foreign)).not.toBeNull();
      // No key anywhere Zillsh writes.
      for (const table of ['runs', 'activities', 'instance_domains'])
        expect(
          JSON.stringify(await db.query(`SELECT * FROM ${table}`)),
        ).not.toContain('PRIVATE KEY');
    },
    7 * MINUTE,
  );
});
