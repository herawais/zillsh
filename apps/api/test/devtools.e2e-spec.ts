import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { SshExec } from '../src/engine/ssh/ssh-exec.js';
import { SecretBox } from '../src/modules/secrets/secret-box.js';
import { createTestApp, resetDatabase, sessionCookie } from './app.js';
import { SETUP_TOKEN } from './test-env.js';

// Uses the compose test server, bootstrapped (T-017, T-033) so Mailpit runs on it:
// docker compose -f compose.dev.yml up -d --wait testserver
const password = 'a long enough password';
const env = process.env as Record<string, string>;
const target = {
  host: 'testserver',
  port: 22,
  user: 'ubuntu',
  privateKey: readFileSync(env.ZILL_TESTSERVER_KEY, 'utf8'),
  hostKey: readFileSync(env.ZILL_TESTSERVER_HOST_KEY, 'utf8')
    .split(' ')
    .slice(0, 2)
    .join(' '),
};
const ssh = new SshExec();
const sh = async (script: string) => {
  const result = await ssh.run(target, ['sh', '-c', script], {
    timeoutMs: 60_000,
  });
  if (result.exitCode !== 0) throw new Error(`${script}\n${result.stderr}`);
  return result.stdout;
};
const b64 = (s: string) => Buffer.from(s).toString('base64');

/** A stand-in for an instance on the test server: its Linux user and a unit that logs a line. */
const standIn = (id: string) => {
  const dropIn = `/etc/systemd/system/zill-odoo@${id}.service.d`;
  const start = `/bin/sh -c 'echo zill-log-${id}; exec sleep 600'`;
  return [
    `id zill_${id} >/dev/null 2>&1 || sudo useradd -m -s /bin/bash zill_${id}`,
    'if [ -f /etc/systemd/system/zill-odoo@.service ]; then',
    `sudo mkdir -p ${dropIn}`,
    `printf '%s\\n' '[Service]' 'User=root' 'WorkingDirectory=' 'EnvironmentFile=' 'ReadWritePaths=' 'ExecStart=' "ExecStart=${start}" | sudo tee ${dropIn}/override.conf >/dev/null`,
    `sudo systemctl daemon-reload && sudo systemctl restart zill-odoo@${id}.service`,
    'else',
    `sudo systemd-run --unit=zill-odoo@${id}.service ${start}`,
    'fi',
  ].join('\n');
};
const removeStandIn = (id: string) =>
  [
    `sudo systemctl stop zill-odoo@${id}.service 2>/dev/null`,
    `sudo rm -rf /etc/systemd/system/zill-odoo@${id}.service.d`,
    'sudo systemctl daemon-reload',
    `sudo userdel -r zill_${id} 2>/dev/null`,
    'true',
  ].join('\n');

/** Places a message in Mailpit as if instance `id` had sent it. */
const sendMail = (id: string, subject: string) =>
  sh(
    `curl -sf -X POST http://127.0.0.1:8025/api/v1/send -H 'Content-Type: application/json' -d '${JSON.stringify(
      {
        From: { Email: 'odoo@example.test', Name: 'Odoo' },
        To: [{ Email: 'customer@example.test' }],
        Subject: subject,
        Text: 'Your password reset link',
        HTML: '<p>Your <b>password</b> reset link</p>',
        Tags: [`zill_${id}`],
      },
    )}'`,
  );

describe('logs, caught mail and the web shell', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: string;
  let developer: string;
  let teamId: string;
  let dev: string; // a development instance
  let prod: string; // a production instance

  const team = (path: string) => `/teams/${teamId}${path}`;

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    ctx = await createTestApp();
    await resetDatabase(ctx.dataSource);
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
    await request(ctx.http)
      .patch(team(''))
      .set('Cookie', owner)
      .send({ baseDomain: 'zill.test' })
      .expect(200);
    const { token } = (
      await request(ctx.http)
        .post(team('/invites'))
        .set('Cookie', owner)
        .send({ role: 'developer' })
    ).body;
    developer = sessionCookie(
      await request(ctx.http)
        .post(`/invites/${token}/accept`)
        .send({ name: 'Dev', email: 'dev@example.test', password }),
    );
    const serverId = (
      await request(ctx.http)
        .post(team('/servers'))
        .set('Cookie', owner)
        .send({ name: 'Box', host: 'testserver', user: 'ubuntu' })
    ).body.id;
    // The test server trusts the compose key, not the one Zillsh generated.
    await ctx.dataSource.query(
      'UPDATE servers SET private_key = $2, host_key = $3, status = $4 WHERE id = $1',
      [
        serverId,
        ctx.app.get(SecretBox).encrypt(target.privateKey),
        target.hostKey,
        'ready',
      ],
    );
    const instanceOf = async (name: string) => {
      const projectId = (
        await request(ctx.http)
          .post(team('/projects'))
          .set('Cookie', owner)
          .send({
            name,
            gitUrl: 'git@testserver:/srv/git/sample_addons.git',
            odooVersion: '17.0',
            serverId,
          })
      ).body.id;
      await request(ctx.http)
        .post(team(`/projects/${projectId}/branches/main/builds`))
        .set('Cookie', owner)
        .expect(202);
      const [{ id }] = await ctx.dataSource.query(
        'SELECT i.id FROM instances i JOIN branches b ON b.id = i.branch_id WHERE b.project_id = $1',
        [projectId],
      );
      return { projectId, id: id as string };
    };
    dev = (await instanceOf('Addons')).id;
    const production = await instanceOf('Shop');
    prod = production.id;
    await request(ctx.http)
      .patch(team(`/projects/${production.projectId}/branches/main`))
      .set('Cookie', owner)
      .send({ stage: 'production' })
      .expect(200);
    await sh(`${standIn(dev)}\n${standIn(prod)}`);
  }, 120_000);

  afterAll(async () => {
    await sh(`${removeStandIn(dev)}\n${removeStandIn(prod)}`).catch(() => {});
    await ctx.app.close();
  });

  it("returns the last lines of an instance's log, to everyone in the team", async () => {
    let lines: string[] = [];
    for (
      let i = 0;
      i < 20 && !lines.some((l) => l.includes(`zill-log-${dev}`));
      i++
    ) {
      if (i) await new Promise((r) => setTimeout(r, 250));
      lines = (
        await request(ctx.http)
          .get(team(`/instances/${dev}/log?lines=50`))
          .set('Cookie', developer)
          .expect(200)
      ).body.lines;
    }
    expect(lines.some((l) => l.includes(`zill-log-${dev}`))).toBe(true);
    expect(lines.some((l) => l.includes(`zill-log-${prod}`))).toBe(false);
    const one = await request(ctx.http)
      .get(team(`/instances/${dev}/log?lines=1`))
      .set('Cookie', owner)
      .expect(200);
    expect(one.body.lines).toHaveLength(1);
    await request(ctx.http)
      .get(team('/instances/zzzzzzzz/log'))
      .set('Cookie', owner)
      .expect(404);
  });

  it("lists and shows an instance's caught mail, and no other instance's", async () => {
    const subject = `Reset ${Date.now()}`;
    await sendMail(dev, subject);
    await sendMail(prod, `${subject} (production)`);

    const list = await request(ctx.http)
      .get(team(`/instances/${dev}/mail`))
      .set('Cookie', developer)
      .expect(200);
    expect(list.body).toEqual([
      expect.objectContaining({
        from: 'Odoo <odoo@example.test>',
        to: ['customer@example.test'],
        subject,
      }),
    ]);
    const shown = await request(ctx.http)
      .get(team(`/instances/${dev}/mail/${list.body[0].id}`))
      .set('Cookie', developer)
      .expect(200);
    expect(shown.body).toMatchObject({
      subject,
      text: expect.stringContaining('password reset'),
      html: expect.stringContaining('<b>password</b>'),
    });

    // Production sends real mail; another instance's message is not found through this one.
    await request(ctx.http)
      .get(team(`/instances/${prod}/mail`))
      .set('Cookie', owner)
      .expect(404);
    const [otherId] = JSON.parse(
      await sh(
        `curl -sf 'http://127.0.0.1:8025/api/v1/search?query=tag:zill_${prod}&limit=1'`,
      ),
    ).messages.map((m: { ID: string }) => m.ID);
    await request(ctx.http)
      .get(team(`/instances/${dev}/mail/${otherId}`))
      .set('Cookie', owner)
      .expect(404);
  });

  it('opens a shell as the instance user and streams its output', async () => {
    await request(ctx.http)
      .post(team(`/instances/${prod}/shell`))
      .set('Cookie', developer)
      .send({})
      .expect(403);
    const { sessionId } = (
      await request(ctx.http)
        .post(team(`/instances/${dev}/shell`))
        .set('Cookie', developer)
        .send({})
        .expect(201)
    ).body;
    const shell = (path = '') =>
      team(`/instances/${dev}/shell/${sessionId}${path}`);

    // Only the opener sees the session, and only through its own instance.
    await request(ctx.http)
      .get(shell('/output'))
      .set('Cookie', owner)
      .expect(404);
    await request(ctx.http)
      .post(shell('/input'))
      .set('Cookie', owner)
      .send({ data: b64('id\n') })
      .expect(404);
    await request(ctx.http)
      .get(team(`/instances/${prod}/shell/${sessionId}/output`))
      .set('Cookie', developer)
      .expect(404);
    await request(ctx.http)
      .post(shell('/input'))
      .set('Cookie', developer)
      .send({ data: 'not base64!' })
      .expect(400);

    await request(ctx.http)
      .post(shell('/input'))
      .set('Cookie', developer)
      .send({ data: b64('echo zill-$((40+2))-ok; whoami; exit\n') })
      .expect(204);
    const stream = await request(ctx.http)
      .get(shell('/output'))
      .set('Cookie', developer)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString()));
        res.on('end', () => done(null, text));
      })
      .expect(200)
      .expect('Content-Type', /text\/event-stream/);
    const events = (stream.body as string)
      .split('\n\n')
      .filter((e) => e.startsWith('event: '))
      .map((e) => ({
        event: e.split('\n')[0].slice(7),
        data: JSON.parse(e.split('\n')[1].slice(6)),
      }));
    const output = events
      .filter((e) => e.event === 'output')
      .map((e) => Buffer.from(e.data.data, 'base64').toString())
      .join('');
    expect(output).toContain('zill-42-ok');
    expect(output).toContain(`zill_${dev}`);
    expect(events.at(-1)?.event).toBe('end');
    expect(events.at(-1)?.data.offset).toBe(
      events.filter((e) => e.event === 'output').at(-1)?.data.offset,
    );

    // Ended: input is refused, and the output can still be read from an offset.
    await request(ctx.http)
      .post(shell('/input'))
      .set('Cookie', developer)
      .send({ data: b64('id\n') })
      .expect(409);
    await request(ctx.http)
      .delete(shell())
      .set('Cookie', developer)
      .expect(204);
  }, 60_000);
});
