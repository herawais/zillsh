import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { Target } from '../ansible/ansible-runner.js';
import { ShellSessions } from './shell-sessions.js';
import { SshExec } from './ssh-exec.js';

// Uses the compose test server: docker compose -f compose.dev.yml up -d --wait testserver
const env = process.env as Record<string, string>;
const target = (): Target => ({
  host: 'testserver',
  port: 22,
  user: 'ubuntu',
  privateKey: readFileSync(env.ZILL_TESTSERVER_KEY, 'utf8'),
  hostKey: readFileSync(env.ZILL_TESTSERVER_HOST_KEY, 'utf8')
    .split(' ')
    .slice(0, 2)
    .join(' '),
});
const tempDirs = () =>
  readdirSync(tmpdir()).filter((n) => n.startsWith('zill-ssh-'));
const until = async (check: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 100));
  }
};

describe('SSH commands and shell sessions', () => {
  const exec = new SshExec();

  beforeAll(async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    // A stand-in instance user (instance id "shtest01"), like T-018 creates: no sudo rights.
    const made = await exec.run(target(), [
      'sh',
      '-c',
      'id zill_shtest01 >/dev/null 2>&1 || sudo useradd -m -s /bin/bash zill_shtest01',
    ]);
    expect(made.exitCode).toBe(0);
  });

  it('runs a command and cleans up after itself', async () => {
    const before = tempDirs();
    const result = await exec.run(target(), ['uname', '-s']);
    expect(result).toMatchObject({ exitCode: 0, stdout: 'Linux\n' });
    // Arguments arrive as single words, whatever they contain.
    const quoted = await exec.run(target(), [
      'printf',
      '%s|',
      "it's",
      '$HOME',
      'a b',
    ]);
    expect(quoted.stdout).toBe("it's|$HOME|a b|");
    expect(tempDirs()).toEqual(before);
  });

  it('refuses a server whose host key does not match', async () => {
    const result = await exec.run(
      {
        ...target(),
        hostKey:
          'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
      },
      ['true'],
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain('Host key verification failed');
  });

  it("opens a shell as the instance's own user, without sudo rights", async () => {
    const shells = new ShellSessions();
    const sid = await shells.open(target(), 'shtest01', 'user-1');
    shells.write(
      sid,
      'user-1',
      Buffer.from('whoami; sudo -n true 2>/dev/null; echo "rc=$?"\n'),
    );
    await until(() => /rc=\d/.test(shells.read(sid, 'user-1').data.toString()));
    const output = shells.read(sid, 'user-1').data.toString();
    expect(output).toContain('zill_shtest01');
    expect(output).toMatch(/rc=1/);

    // Reading from the returned offset gives only what is new.
    const { next } = shells.read(sid, 'user-1');
    shells.write(sid, 'user-1', Buffer.from('echo second-line\n'));
    await until(() =>
      shells.read(sid, 'user-1', next).data.toString().includes('second-line'),
    );
    expect(shells.read(sid, 'user-1', next).data.toString()).not.toContain(
      'rc=1',
    );
    expect(shells.read(sid, 'user-1', 0).data.toString()).toContain('rc=1');

    // Someone else's session does not exist for them.
    expect(() => shells.read(sid, 'user-2')).toThrow('Shell not found');
    shells.closeAll();
  }, 60_000);

  it('closes an idle shell and ends its process', async () => {
    const shells = new ShellSessions({ idleMs: 500, checkEveryMs: 100 });
    const sid = await shells.open(target(), 'shtest01', 'user-1');
    await until(() => shells.read(sid, 'user-1').closed, 20_000);
    expect(() => shells.write(sid, 'user-1', Buffer.from('x'))).toThrow(
      'This shell has ended',
    );
    shells.closeAll();
  }, 30_000);

  it('refuses a bad instance id before starting any process', async () => {
    const spawned: string[] = [];
    const watching = new ShellSessions({}, ((
      cmd: string,
      ...rest: unknown[]
    ) => {
      spawned.push(cmd);
      return (spawn as (...a: unknown[]) => ReturnType<typeof spawn>)(
        cmd,
        ...rest,
      );
    }) as unknown as typeof spawn);
    for (const bad of ['../root', 'abc', "abcdefg'", 'ABCDEFGH', 'abcdefghi'])
      await expect(watching.open(target(), bad, 'user-1')).rejects.toThrow(
        'Invalid instance id',
      );
    expect(spawned).toEqual([]);
    watching.closeAll();
  });
});
