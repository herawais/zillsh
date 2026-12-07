import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AnsibleRunner, type Target } from './ansible-runner.js';

// Runs real playbooks against the compose test server. Start it first:
//   docker compose -f compose.dev.yml up -d --wait testserver
const env = process.env as Record<string, string>;
const MINUTE = 60_000;

const testserver = (): Target => ({
  host: 'testserver',
  port: 22,
  user: 'ubuntu',
  privateKey: readFileSync(env.ZILL_TESTSERVER_KEY, 'utf8'),
  hostKey: readFileSync(env.ZILL_TESTSERVER_HOST_KEY, 'utf8')
    .split(' ')
    .slice(0, 2)
    .join(' '),
});
const runDirs = () =>
  readdirSync(tmpdir()).filter((name) => name.startsWith('zill-run-'));

// Records what the runner spawns, and the run folder's modes at that moment.
const spawned: {
  args: string[];
  env: NodeJS.ProcessEnv;
  dirMode: number;
  keyMode: number;
}[] = [];
const recordingSpawn = ((
  command: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv },
) => {
  const runDir = dirname(args[1]);
  spawned.push({
    args,
    env: options.env,
    dirMode: statSync(runDir).mode & 0o777,
    keyMode: statSync(join(runDir, 'id_key')).mode & 0o777,
  });
  return spawn(command, args, options);
}) as unknown as typeof spawn;

const runner = new AnsibleRunner(
  { ansibleDir: env.ZILL_ANSIBLE_DIR, playbookTimeoutMs: 10 * MINUTE },
  recordingSpawn,
);

describe('AnsibleRunner', () => {
  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
  });

  it(
    'bootstraps the test server, streaming output and returning the result',
    async () => {
      const before = runDirs();
      const lines: { line: string; at: number }[] = [];
      const target = testserver();

      const run = await runner.run({
        target,
        playbook: 'server_bootstrap',
        vars: { zill_probe: 'value-that-must-stay-out-of-args' },
        onLine: (line) => lines.push({ line, at: Date.now() }),
      });

      expect(run).toMatchObject({ ok: true, exitCode: 0, timedOut: false });
      // The contract's fields (more may be added, never removed).
      expect(Object.keys(run.result ?? {})).toEqual(
        expect.arrayContaining([
          'nginx_version',
          'postgres_version',
          'ubuntu_version',
          'uv_version',
          'python_versions',
          'wkhtmltopdf_version',
        ]),
      );

      // Streaming: lines arrived over the whole run, not in one burst at the end.
      expect(lines.length).toBeGreaterThan(10);
      expect(lines.at(-1)!.at - lines[0].at).toBeGreaterThan(1000);
      expect(lines.some(({ line }) => line.startsWith('PLAY RECAP'))).toBe(
        true,
      );

      // Secrets: files only, never arguments or environment.
      const call = spawned.at(-1)!;
      expect(call.dirMode).toBe(0o700);
      expect(call.keyMode).toBe(0o600);
      const visible = [...call.args, ...Object.values(call.env)].join('\n');
      expect(visible).not.toContain(target.privateKey.split('\n')[1]);
      expect(visible).not.toContain('value-that-must-stay-out-of-args');
      expect(Object.keys(call.env)).not.toContain('DATABASE_URL');
      expect(Object.keys(call.env)).not.toContain('REDIS_URL');

      expect(runDirs()).toEqual(before);
    },
    10 * MINUTE,
  );

  it(
    'reports an unreachable server as a failed run',
    async () => {
      const before = runDirs();
      const run = await runner.run({
        target: { ...testserver(), host: 'unreachable.invalid' },
        playbook: 'server_bootstrap',
      });
      expect(run).toMatchObject({
        ok: false,
        timedOut: false,
        result: undefined,
      });
      expect(run.exitCode).not.toBe(0);
      expect(runDirs()).toEqual(before);
    },
    MINUTE,
  );

  it(
    'refuses a server whose host key does not match',
    async () => {
      const lines: string[] = [];
      const run = await runner.run({
        target: {
          ...testserver(),
          hostKey:
            'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
        },
        playbook: 'server_bootstrap',
        onLine: (line) => lines.push(line),
      });
      expect(run.ok).toBe(false);
      expect(lines.join('\n')).toContain('Host key verification failed');
    },
    MINUTE,
  );

  it(
    'stops a run that takes longer than its timeout',
    async () => {
      const before = runDirs();
      const started = Date.now();
      const run = await runner.run({
        target: testserver(),
        playbook: 'server_bootstrap',
        timeoutMs: 3000,
      });
      expect(run).toMatchObject({
        ok: false,
        timedOut: true,
        result: undefined,
      });
      expect(Date.now() - started).toBeLessThan(3000 + 5000 + 2000);
      expect(runDirs()).toEqual(before);
    },
    MINUTE,
  );

  it('rejects values that Ansible would evaluate as templates', async () => {
    const evil = "{{ lookup('pipe', 'id') }}";
    await expect(
      runner.run({
        target: { ...testserver(), host: evil },
        playbook: 'server_bootstrap',
      }),
    ).rejects.toThrow('Invalid host');
    await expect(
      runner.run({
        target: { ...testserver(), user: evil },
        playbook: 'server_bootstrap',
      }),
    ).rejects.toThrow('Invalid SSH user');
    await expect(
      runner.run({
        target: {
          ...testserver(),
          hostKey: 'ssh-ed25519 AAAA\n* ssh-rsa BBBB',
        },
        playbook: 'server_bootstrap',
      }),
    ).rejects.toThrow('Invalid host key');
    await expect(
      runner.run({ target: testserver(), playbook: '../etc/passwd' }),
    ).rejects.toThrow('Invalid playbook name');
    await expect(
      runner.run({
        target: { ...testserver(), host: '-oProxyCommand=id' },
        playbook: 'server_bootstrap',
      }),
    ).rejects.toThrow('Invalid host');
  });
});
