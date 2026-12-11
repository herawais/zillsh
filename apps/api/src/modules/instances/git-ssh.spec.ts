import { readdir } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { LISTING_PROBLEMS } from './git-refs.js';
import { listSshBranches, sshProblem, sshRepository } from './git-ssh.js';

// The listing against a real git host over SSH is in the instances e2e spec,
// with the test server's sample repository.
const KEY =
  '-----BEGIN OPENSSH PRIVATE KEY-----\nnot a real key\n-----END OPENSSH PRIVATE KEY-----\n';
const leftovers = async () =>
  (await readdir(tmpdir())).filter((name) => name.startsWith('zill-git-'));

describe('SSH repository URLs', () => {
  it('reads the user, host, port and the path git-upload-pack takes', () => {
    expect(sshRepository('git@github.com:acme/addons.git')).toEqual({
      user: 'git',
      host: 'github.com',
      port: 22,
      path: 'acme/addons.git',
    });
    expect(sshRepository('git@testserver:/srv/git/sample_addons.git')).toEqual({
      user: 'git',
      host: 'testserver',
      port: 22,
      path: '/srv/git/sample_addons.git',
    });
    expect(
      sshRepository('ssh://git@gitea.example.test:2222/acme/addons.git'),
    ).toEqual({
      user: 'git',
      host: 'gitea.example.test',
      port: 2222,
      path: '/acme/addons.git',
    });
    // As git reads it: a home-relative path.
    expect(sshRepository('ssh://me@host.example/~me/x.git')?.path).toBe(
      '~me/x.git',
    );
  });

  it('refuses what is not one, and paths an option could hide in', () => {
    for (const url of [
      'https://github.com/acme/addons.git',
      'git@host:-oProxyCommand=x',
      "git@host:a'b",
      'git@host:a b',
      'ssh://git@host:70000/x.git',
      'file:///etc/passwd',
    ])
      expect(sshRepository(url)).toBeNull();
  });
});

describe("what ssh's failure means", () => {
  it('reads the deploy key refused, a missing repository, a timeout and the rest', () => {
    expect(
      sshProblem('git@203.0.113.7: Permission denied (publickey).\n', 255),
    ).toBe('unreadable');
    for (const stderr of [
      'ERROR: Repository not found.\n',
      "fatal: '/srv/git/x.git' does not appear to be a git repository\n",
      'GitLab: The project you were looking for could not be found.\n',
    ])
      expect(sshProblem(stderr, 1)).toBe('not_found');
    expect(
      sshProblem(
        'ssh: connect to host 203.0.113.7 port 22: Connection timed out\n',
        255,
      ),
    ).toBe('timeout');
    expect(
      sshProblem(
        'ssh: connect to host 127.0.0.1 port 1: Connection refused\n',
        255,
      ),
    ).toBe('unreachable');
    // The session opened, the command failed: no repository there.
    expect(sshProblem('fatal: unrecognized command\n', 128)).toBe('not_found');
    expect(sshProblem('', null)).toBe('unreachable');
  });
});

describe('listing over SSH', () => {
  let silent: Server;
  let port: number;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    // Accepts connections and never says a word.
    silent = createServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) =>
      silent.listen(0, '127.0.0.1', resolve),
    );
    port = (silent.address() as AddressInfo).port;
  });
  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => silent.close(resolve));
  });

  it('in production, refuses private addresses before connecting', async () => {
    for (const url of [
      'git@127.0.0.1:acme/addons.git',
      'git@10.0.0.8:acme/addons.git',
      'ssh://git@169.254.169.254/acme/addons.git',
    ])
      await expect(listSshBranches(url, KEY, true)).rejects.toThrow(
        LISTING_PROBLEMS.private_address,
      );
    expect(sockets).toHaveLength(0);
    expect(await leftovers()).toEqual([]);
  });

  it('says so when nothing listens, or no host has that name', async () => {
    await expect(
      listSshBranches('ssh://git@127.0.0.1:1/acme/addons.git', KEY, false),
    ).rejects.toThrow(LISTING_PROBLEMS.unreachable);
    await expect(
      listSshBranches('git@nowhere.invalid:acme/addons.git', KEY, false),
    ).rejects.toThrow(LISTING_PROBLEMS.not_found);
    expect(await leftovers()).toEqual([]);
  });

  it('gives up after the time allowed, and leaves no key behind', async () => {
    const started = Date.now();
    await expect(
      listSshBranches(
        `ssh://git@127.0.0.1:${port}/acme/addons.git`,
        KEY,
        false,
        500,
      ),
    ).rejects.toThrow(LISTING_PROBLEMS.timeout);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(sockets.length).toBeGreaterThan(0);
    expect(await leftovers()).toEqual([]);
  });
});
