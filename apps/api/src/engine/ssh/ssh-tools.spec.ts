import { execFileSync, spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprint, HostKeyScanError, SshTools } from './ssh-tools.js';

// scanHostKey's tests use the compose test server. Start it first:
//   docker compose -f compose.dev.yml up -d --wait testserver
const tempDirs = () =>
  readdirSync(tmpdir()).filter((name) => name.startsWith('zill-ssh-'));
const tools = new SshTools();

describe('SshTools', () => {
  it('generates an Ed25519 key pair whose halves match, leaving no files', async () => {
    const before = tempDirs();
    const { privateKey, publicKey } = await tools.generateKeyPair();

    expect(privateKey).toContain('BEGIN OPENSSH PRIVATE KEY');
    expect(publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+/]+=* zill$/);

    const dir = mkdtempSync(join(tmpdir(), 'check-'));
    try {
      writeFileSync(join(dir, 'key'), privateKey, { mode: 0o600 });
      const derived = execFileSync(
        'ssh-keygen',
        ['-y', '-f', join(dir, 'key')],
        { encoding: 'utf8' },
      );
      expect(derived.split(' ').slice(0, 2)).toEqual(
        publicKey.split(' ').slice(0, 2),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(tempDirs()).toEqual(before);
  });

  it("reads the test server's host key and its fingerprint", async () => {
    await lookup('testserver').catch(() => {
      throw new Error(
        'The test server is not running: docker compose -f compose.dev.yml up -d --wait testserver',
      );
    });
    const keyFile = process.env.ZILL_TESTSERVER_HOST_KEY as string;
    const expectedKey = readFileSync(keyFile, 'utf8')
      .split(' ')
      .slice(0, 2)
      .join(' ');
    const expectedFingerprint = execFileSync('ssh-keygen', ['-lf', keyFile], {
      encoding: 'utf8',
    }).split(' ')[1];

    const scanned = await tools.scanHostKey('testserver', 22);
    expect(scanned).toEqual({
      hostKey: expectedKey,
      fingerprint: expectedFingerprint,
    });
    expect(fingerprint(expectedKey)).toBe(expectedFingerprint);
  });

  it('fails readably and within 15 seconds for an unreachable host', async () => {
    const started = Date.now();
    const error = await tools
      .scanHostKey('unreachable.invalid', 22)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HostKeyScanError);
    expect((error as Error).message).toMatch(
      /^Could not read an Ed25519 host key from unreachable\.invalid on port 22/,
    );
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 20_000);

  it('refuses a bad host or port before starting any process', async () => {
    const spawned: string[] = [];
    const watching = new SshTools(((command: string, ...rest: unknown[]) => {
      spawned.push(command);
      return (spawn as (...args: unknown[]) => ReturnType<typeof spawn>)(
        command,
        ...rest,
      );
    }) as unknown as typeof spawn);

    for (const host of [
      '-oProxyCommand=id',
      "{{ lookup('pipe','id') }}",
      'a b',
      '',
    ])
      await expect(watching.scanHostKey(host, 22)).rejects.toThrow(
        'Invalid host',
      );
    await expect(watching.scanHostKey('testserver', 0)).rejects.toThrow(
      'Invalid SSH port',
    );
    await expect(watching.scanHostKey('testserver', 70_000)).rejects.toThrow(
      'Invalid SSH port',
    );
    expect(spawned).toEqual([]);
  });
});
