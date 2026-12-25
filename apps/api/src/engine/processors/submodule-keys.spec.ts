import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { get } from 'node:http';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import {
  createTestApp,
  resetDatabase,
  sessionCookie,
} from '../../../test/app.js';
import { SETUP_TOKEN } from '../../../test/test-env.js';
import { fixture, testServer as target } from '../../../test/testserver.js';
import { type ClusterConfig, loadConfig } from '../../config/config.js';
import { databaseOptions } from '../../config/database.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { ClusterClient } from '../cluster/cluster-client.js';
import { InstancePods } from '../cluster/instance-pods.js';
import { partOf } from '../cluster/instance-objects.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { SERVER_BOOTSTRAP } from '../jobs.js';
import { SshExec } from '../ssh/ssh-exec.js';
import { EngineWorkersModule } from './engine-workers.module.js';

// Private submodules (T-147, decision 0018), from the API to the checkout, on
// the test server and in the cluster: a repository `parent`, whose submodule
// `middle` has the submodule `shared` by a relative URL. The git server gives
// each key one repository, as GitHub does.
//   docker compose -f compose.dev.yml up -d --wait testserver cluster
// Without the cluster its half is skipped. On a fresh test server the first
// deploy takes about 10 minutes.
const MINUTE = 60_000;
const password = 'a long enough password';
const GIT = 'git@testserver:/srv/git/private';
vi.stubEnv('ZILL_CLUSTER_INGRESS_ANNOTATIONS', '{}');
const config = loadConfig().cluster as ClusterConfig;
const reachable =
  existsSync(config.kubeconfig ?? '') &&
  (await new ClusterClient(config)
    .connect()
    .version()
    .then(
      () => true,
      () => false,
    ));

/** infra/ansible/tests/private-submodules.sh: publish, link, authorize <name> <key>. */
const submodules = (...args: string[]) =>
  execFileSync('/workspace/infra/ansible/tests/private-submodules.sh', args, {
    encoding: 'utf8',
  })
    .trim()
    .split('\n');

const loginPage = (host: string, hostname: string) =>
  new Promise<number>((resolve, reject) =>
    get({ host, path: '/web/login', headers: { Host: hostname } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    }).on('error', reject),
  );

describe('private submodules', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let workers: INestApplicationContext;
  let db: DataSource;
  let queue: Queue;
  let owner: string;
  let teamId: string;

  const team = (path: string) => `/teams/${teamId}${path}`;
  const call = async (
    method: 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body: object,
    status: number,
  ) =>
    (
      await request(ctx.http)
        [method](team(path))
        .set('Cookie', owner)
        .send(body)
        .expect(status)
    ).body;
  const settled = async (runId: string, minutes: number) => {
    const deadline = performance.now() + minutes * MINUTE;
    let row: { status: string; log: string };
    do {
      await new Promise((r) => setTimeout(r, 1000));
      [row] = await db.query('SELECT status, log FROM runs WHERE id = $1', [
        runId,
      ]);
    } while (
      ['queued', 'running'].includes(row.status) &&
      performance.now() < deadline
    );
    return row;
  };
  const onServer = async (script: string) => {
    const done = await new SshExec().run(
      target,
      ['sudo', '-n', 'sh', '-c', script],
      { timeoutMs: 120_000 },
    );
    expect(done.exitCode, done.stderr).toBe(0);
    return done.stdout.trim();
  };
  /** The lines of every private key Zillsh holds that only that key has. */
  const keyLines = async () =>
    (
      (await db.query(
        `SELECT deploy_private_key AS key FROM repositories
         UNION ALL SELECT private_key FROM submodule_keys`,
      )) as { key: string }[]
    ).flatMap(({ key }) =>
      workers
        .get(SecretBox)
        .decrypt(key)
        .split('\n')
        .filter(
          (line) =>
            line.length > 30 && !/^(b3BlbnNzaC1rZXktdjE|-----)/.test(line),
        ),
    );

  beforeAll(async () => {
    ctx = await createTestApp();
    db = ctx.dataSource;
    queue = ctx.app.get<Queue>(getQueueToken(ENGINE_QUEUE));
    await resetDatabase(db);
    await queue.obliterate({ force: true });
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
        password,
        token: SETUP_TOKEN,
      }),
    );
    teamId = (
      await request(ctx.http)
        .post('/teams')
        .set('Cookie', owner)
        .send({ name: 'Ops' })
    ).body.id;
    await call('patch', '', { baseDomain: 'zill.test' }, 200);
    fixture('publish');
  }, 2 * MINUTE);

  afterAll(async () => {
    await workers?.close();
    await ctx?.app.close();
  });

  const lives = async (where: 'server' | 'cluster') => {
    const onCluster = where === 'cluster';
    let serverId: string;
    if (onCluster) {
      [{ id: serverId }] = await db.query(
        `INSERT INTO servers (team_id, name, kind, status) VALUES ($1, 'K8s', 'cluster', 'ready') RETURNING id`,
        [teamId],
      );
    } else {
      // A run that crashed may have left instances running on our ports.
      await onServer("systemctl stop 'zill-odoo@*' 2>/dev/null; true");
      serverId = (
        await call(
          'post',
          '/servers',
          { name: 'Box', host: 'testserver', user: 'ubuntu' },
          201,
        )
      ).id;
      await db.query(
        `UPDATE servers SET private_key = $2, host_key = $3, status = 'ready' WHERE id = $1`,
        [
          serverId,
          workers.get(SecretBox).encrypt(target.privateKey),
          target.hostKey,
        ],
      );
      const [{ id: runId }] = await db.query(
        `INSERT INTO runs (server_id, playbook, status) VALUES ($1, 'server_bootstrap', 'queued') RETURNING id`,
        [serverId],
      );
      await queue.add(SERVER_BOOTSTRAP, { serverId, runId }, { jobId: runId });
      expect((await settled(runId, 10)).status).toBe('success');
    }

    // An instance with the parent alone, before it has submodules.
    submodules('publish');
    await queue.pause();
    const { instance, update } = (await call(
      'post',
      '/instances',
      { name: `private-${where}`, serverId, odooVersion: '17.0' },
      201,
    )) as {
      instance: { id: string; hostname: string };
      update: { runId: string };
    };
    const of = `/instances/${instance.id}`;
    const repository = (await call(
      'post',
      `${of}/repositories`,
      { url: `${GIT}/parent.git` },
      201,
    )) as { id: string; deployKey: string };
    submodules('authorize', 'parent', repository.deployKey);
    await queue.resume();

    /** What a file of the checkout holds, or '' when it isn't there. */
    const file = async (path: string) => {
      if (!onCluster)
        return onServer(
          `cat /opt/zill/instances/${instance.id}/repos/${repository.id}/${path} 2>/dev/null; true`,
        );
      const [row] = await db.query(
        'SELECT id, database_name AS "databaseName" FROM instances WHERE id = $1',
        [instance.id],
      );
      const read = await new InstancePods(new ClusterClient(config)).run(row, [
        'sh',
        '-c',
        `cat /release/repos/${repository.id}/${path} 2>/dev/null; true`,
      ]);
      expect(read.exitCode, read.stderr).toBe(0);
      return read.stdout.trim();
    };
    /** Ends a run: its log has no key, and nothing of the keys is left behind it. */
    const ended = async (runId: string, status: string) => {
      const row = await settled(runId, 25);
      expect(row.status, row.log.slice(-4000)).toBe(status);
      expect(row.log).not.toContain('PRIVATE KEY');
      const lines = await keyLines();
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(row.log).not.toContain(line);
      if (onCluster) {
        await vi.waitFor(
          async () =>
            expect(
              await new ClusterClient(config)
                .connect()
                .list('v1', 'Secret', partOf(instance.id, 'job')),
            ).toEqual([]),
          { timeout: 30_000, interval: 1000 },
        );
      } else {
        const home = `/opt/zill/instances/${instance.id}`;
        expect(await onServer(`ls ${home}/.ssh`)).toBe(
          ['known_hosts', `repo_${repository.id}`].join('\n'),
        );
        // Nowhere else either: every private key in its home is the repository's own.
        expect(
          await onServer(
            `grep -rlI 'OPENSSH PRIVATE KEY' ${home} --exclude-dir=venv --exclude-dir=.cache; true`,
          ),
        ).toBe(`${home}/.ssh/repo_${repository.id}`);
      }
      return row.log;
    };
    const updated = async (status: string) =>
      ended(
        (await call('post', `${of}/updates`, {}, 202)).update.runId,
        status,
      );
    const answers = () =>
      vi.waitFor(
        async () =>
          expect(
            await loginPage(
              onCluster ? 'cluster' : 'testserver',
              instance.hostname,
            ),
          ).toBe(200),
        { timeout: 60_000, interval: 1000 },
      );
    const choose = (ids: string[]) =>
      call(
        'patch',
        `${of}/repositories/${repository.id}`,
        { submoduleKeyIds: ids },
        200,
      );
    /** As the first deploy left it, though its branch goes on. */
    const untouched = async (commit: string) => {
      await answers();
      expect(await file('.gitmodules')).toBe('');
      const [row] = await db.query(
        'SELECT deployed_commit FROM repositories WHERE id = $1',
        [repository.id],
      );
      expect(row.deployed_commit).toBe(commit);
      if (!onCluster)
        expect(
          await onServer(
            `runuser -u zill_${instance.id} -- git -C /opt/zill/instances/${instance.id}/repos/${repository.id} rev-parse HEAD`,
          ),
        ).toBe(commit);
    };

    await ended(update.runId, 'success');
    const [{ deployed_commit: first }] = await db.query(
      'SELECT deployed_commit FROM repositories WHERE id = $1',
      [repository.id],
    );
    await untouched(first);

    // The team has both keys, and both read their repository. Their URLs are
    // written another way than .gitmodules has them.
    const [parent, middle, shared] = submodules('link');
    const middleKey = (await call(
      'post',
      '/submodule-keys',
      { url: 'ssh://git@TestServer:22/srv/git/private/middle' },
      201,
    )) as { id: string; publicKey: string };
    const sharedKey = (await call(
      'post',
      '/submodule-keys',
      { url: `${GIT}/shared.git` },
      201,
    )) as { id: string; publicKey: string };
    submodules('authorize', 'middle', middleKey.publicKey);
    submodules('authorize', 'shared', sharedKey.publicKey);

    // None chosen: the first submodule's repository refuses the parent's key.
    let log = await updated('failed');
    expect(log).toContain(`Could not check out repository ${GIT}/parent.git`);
    expect(log).toContain(`${GIT}/middle.git`);
    expect(log).not.toContain(`${GIT}/shared.git`);
    await untouched(first);

    // One chosen: the other never reaches the run, and the nested one fails.
    if (!onCluster)
      await onServer(
        `install -d -o zill_${instance.id} -m 0700 /opt/zill/instances/${instance.id}/.ssh/submodules && echo left >/opt/zill/instances/${instance.id}/.ssh/submodules/by-a-killed-run`,
      );
    await choose([middleKey.id]);
    log = await updated('failed');
    expect(log).toContain(`${GIT}/shared.git`);
    await untouched(first);

    // Both: every submodule at the commit its parent pins, not its branch's head.
    await choose([middleKey.id, sharedKey.id]);
    const pinned = async (commits: string[]) => {
      await answers();
      const [row] = await db.query(
        'SELECT deployed_commit FROM repositories WHERE id = $1',
        [repository.id],
      );
      expect(row.deployed_commit).toBe(commits[0]);
      expect((await file('CHANGES.md')).split('\n').at(-1)).toBe(
        `- Pin middle at ${commits[1]}`,
      );
      expect((await file('middle/CHANGES.md')).split('\n').at(-1)).toBe(
        `- Pin shared at ${commits[2]}`,
      );
      expect((await file('middle/shared/CHANGES.md')).split('\n').at(-1)).toBe(
        '- A pinned commit',
      );
      expect(await file('middle/shared/zill_shared/__manifest__.py')).toContain(
        'Zillsh shared',
      );
      if (!onCluster) {
        const checkout = `/opt/zill/instances/${instance.id}/repos/${repository.id}`;
        expect(
          await onServer(
            `for path in . middle middle/shared; do runuser -u zill_${instance.id} -- git -C ${checkout}/$path rev-parse HEAD; done`,
          ),
        ).toBe(commits.join('\n'));
      }
    };
    await updated('success');
    await pinned([parent, middle, shared]);

    // The pins move, and submodules already there follow.
    const moved = submodules('link');
    await updated('success');
    await pinned(moved);

    // In the cluster, new Python requirements build the release again.
    if (onCluster) {
      const saved = await call(
        'put',
        `${of}/settings/requirements`,
        { text: 'phonenumbers==8.13.40\n', basedOn: null },
        202,
      );
      await ended(saved.runId, 'success');
      await pinned(moved);
    }

    const removal = await call('delete', of, {}, 202);
    expect((await settled(removal.runId, 5)).status).toBe('success');
    await call('delete', `/submodule-keys/${middleKey.id}`, {}, 204);
    await call('delete', `/submodule-keys/${sharedKey.id}`, {}, 204);
  };

  it('on a server', () => lives('server'), 60 * MINUTE);

  it.runIf(reachable)('in the cluster', () => lives('cluster'), 60 * MINUTE);
});
