// SSH work the api needs without spawning processes itself: a key pair for a
// new server, and the host key a server offers.
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertHost, assertHostKey, assertPort } from './rules.js';

export interface KeyPair {
  /** OpenSSH private key. Store it encrypted. */
  privateKey: string;
  /** One authorized_keys line, ending in the comment "zill". */
  publicKey: string;
}

export interface ScannedHostKey {
  /** "ssh-ed25519 AAAA…", ready to store as the server's host key. */
  hostKey: string;
  /** "SHA256:…", as `ssh-keygen -lf` prints it. */
  fingerprint: string;
}

/** A server's host key could not be read. The message is safe to show. */
export class HostKeyScanError extends Error {}

const SCAN_TIMEOUT_S = 10;

/** The fingerprint OpenSSH shows for a public key. */
export function fingerprint(hostKey: string): string {
  assertHostKey(hostKey);
  const blob = Buffer.from(hostKey.split(' ')[1], 'base64');
  return `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
}

export class SshTools {
  constructor(private readonly spawn: typeof nodeSpawn = nodeSpawn) {}

  async generateKeyPair(): Promise<KeyPair> {
    const dir = await mkdtemp(join(tmpdir(), 'zill-ssh-')); // mode 0700
    try {
      const file = join(dir, 'key');
      const { code, stderr } = await this.exec(
        'ssh-keygen',
        ['-q', '-t', 'ed25519', '-N', '', '-C', 'zill', '-f', file],
        30_000,
      );
      if (code !== 0) throw new Error(`ssh-keygen failed: ${stderr.trim()}`);
      return {
        privateKey: await readFile(file, 'utf8'),
        publicKey: (await readFile(`${file}.pub`, 'utf8')).trim(),
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async scanHostKey(host: string, port: number): Promise<ScannedHostKey> {
    assertHost(host);
    assertPort(port);
    const { stdout, stderr } = await this.exec(
      'ssh-keyscan',
      [
        '-t',
        'ed25519',
        '-T',
        String(SCAN_TIMEOUT_S),
        '-p',
        String(port),
        '--',
        host,
      ],
      (SCAN_TIMEOUT_S + 5) * 1000,
    );
    const line = stdout.split('\n').find((l) => l && !l.startsWith('#'));
    const hostKey = line?.split(' ').slice(1, 3).join(' ');
    if (!hostKey) {
      const reason = stderr
        .split('\n')
        .find((l) => l && !l.startsWith('#'))
        ?.trim();
      throw new HostKeyScanError(
        `Could not read an Ed25519 host key from ${host} on port ${port}` +
          (reason
            ? `: ${reason}`
            : '. Check the host, the port and that SSH is running.'),
      );
    }
    return { hostKey, fingerprint: fingerprint(hostKey) };
  }

  private exec(
    command: string,
    args: string[],
    timeoutMs: number,
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = this.spawn(command, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, HOME: process.env.HOME },
      });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  }
}
