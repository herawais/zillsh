// The compose test server, for tests that run real playbooks or SSH commands:
//   docker compose -f compose.dev.yml up -d --wait testserver
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { get } from 'node:http';

const env = process.env as Record<string, string>;

/** How to reach the test server as the management user, with the compose key. */
export const testServer = {
  host: 'testserver',
  port: 22,
  user: 'ubuntu',
  privateKey: readFileSync(env.ZILL_TESTSERVER_KEY, 'utf8'),
  hostKey: readFileSync(env.ZILL_TESTSERVER_HOST_KEY, 'utf8')
    .split(' ')
    .slice(0, 2)
    .join(' '),
};

/** T-018's fixture repository: publish, authorize <key>, commit [<message>], see infra/ansible/AGENTS.md. */
export const fixture = (...args: string[]) =>
  execFileSync('/workspace/infra/ansible/tests/sample-addons.sh', args, {
    encoding: 'utf8',
  }).trim();

/** GET a path through the test server's Nginx by host name (fetch drops a Host header). */
export const viaNginx = (hostname: string, path = '/web/login') =>
  new Promise<{ status: number; body: string }>((resolve, reject) =>
    get({ host: 'testserver', path, headers: { Host: hostname } }, (res) => {
      let body = '';
      res.on('data', (chunk: Buffer) => (body += chunk.toString()));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    }).on('error', reject),
  );
