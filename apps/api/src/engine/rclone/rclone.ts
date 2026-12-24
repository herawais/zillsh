// The control plane's rclone, for SFTP backup storages and server folders
// (decision 0011, point 10): checking a storage, deleting backups, and
// streaming one of a backup's files. Each call writes rclone.conf, the
// recorded host key and the storage's key into a private folder (0700, files
// 0600), removed when the call ends. No secret is ever on a command line or in
// an environment: a password reaches `rclone obscure -` on its standard input,
// and only its obscured form goes into rclone.conf, which rclone needs.
import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Writable } from 'node:stream';
import { assertHost, assertHostKey, assertPort } from '../ssh/rules.js';

/** How to reach an SFTP storage. Exactly one of privateKey and password. */
export interface SftpRemote {
  host: string;
  port: number;
  user: string;
  /** The recorded host key, "<type> <key>": checked on every connection. */
  hostKey: string;
  privateKey?: string;
  password?: string;
}

/** Why rclone could not use a storage, in plain words. Never holds a secret. */
export class RcloneError extends Error {}

// What the playbooks accept, so the api can refuse anything else (contract:
// zill_sftp_user and zill_sftp_path in playbook-contract.md).
/** Letters, digits, ".", "_", "@" and "-", at most 64, not "-" first. */
export const SFTP_USER = /^[A-Za-z0-9._@][A-Za-z0-9._@-]{0,63}$/;
const PART = String.raw`(?!\.\.?(?:\/|$))[A-Za-z0-9._-]+`;
/** "/", or parts of letters, digits, ".", "_" and "-", absolute or not, no "/" at the end, no part "." or "..". */
export const SFTP_PATH = new RegExp(`^(?:\\/|\\/?${PART}(?:\\/${PART})*)$`);
/** backup_folder's zill_backup_folder: absolute, not "/", the same parts. */
export const BACKUP_FOLDER = new RegExp(`^(?:\\/${PART})+$`);

/** rclone's algorithms for each type of host key, as the backup role offers them. */
const ALGORITHMS: Record<string, string> = {
  'ssh-ed25519': 'ssh-ed25519',
  'ecdsa-sha2-nistp256': 'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384': 'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521': 'ecdsa-sha2-nistp521',
  'ssh-rsa': 'rsa-sha2-512 rsa-sha2-256 ssh-rsa',
};
/** The host key types an SFTP storage may have, most preferred first. */
export const HOST_KEY_TYPES = Object.keys(ALGORITHMS);

/** rclone's remote for a file or folder under an SFTP path: "zill:<path>/<parts>". */
export const remotePath = (path: string, ...parts: string[]) =>
  `zill:${[path.replace(/\/$/, ''), ...parts].join('/')}`;

/** Checks what reaches rclone.conf and known_hosts, so no value can add a line of its own. */
function assertRemote(remote: SftpRemote): void {
  assertHost(remote.host);
  assertPort(remote.port);
  if (!SFTP_USER.test(remote.user)) throw new Error('Invalid SFTP user');
  assertHostKey(remote.hostKey);
  if (!ALGORITHMS[remote.hostKey.split(' ')[0]])
    throw new Error('Unsupported host key type');
  if (!remote.privateKey === !remote.password)
    throw new Error('Give an SFTP storage either a key or a password');
}

/** The known_hosts line for the remote, as ssh writes one. */
export const knownHostsLine = (remote: SftpRemote) =>
  `${remote.port === 22 ? remote.host : `[${remote.host}]:${remote.port}`} ${remote.hostKey.split(' ').slice(0, 2).join(' ')}`;

/**
 * rclone.conf for the remote "zill", with its files in `dir`: the same
 * settings as the backup role's. With a password, `obscured` is
 * `rclone obscure`'s answer.
 */
export function rcloneConfig(
  remote: SftpRemote,
  dir: string,
  obscured?: string,
): string {
  return [
    '[zill]',
    'type = sftp',
    `host = ${remote.host}`,
    `port = ${remote.port}`,
    `user = ${remote.user}`,
    remote.password
      ? `pass = ${obscured}`
      : `key_file = ${join(dir, 'sftp_key')}`,
    `known_hosts_file = ${join(dir, 'known_hosts')}`,
    `host_key_algorithms = ${ALGORITHMS[remote.hostKey.split(' ')[0]]}`,
    // SFTP alone: rclone runs no command on the server, which an SFTP-only user can't.
    'shell_type = none',
    'md5sum_command = none',
    'sha1sum_command = none',
    '',
  ].join('\n');
}

/** rclone's last line, without its date and level. */
const lastLine = (stderr: string) =>
  stderr
    .trim()
    .split('\n')
    .at(-1)
    ?.replace(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d (?:[A-Z]+ ?: )?/, '')
    .trim();

/**
 * Why rclone failed, in the playbooks' words (playbook-contract.md,
 * instance_backup): a host key that doesn't match, a refused login, a path
 * it can't use, else rclone's own last line.
 */
export function sftpProblem(
  stderr: string,
  remote: Pick<SftpRemote, 'user' | 'password'>,
  path: string,
  access: 'write to' | 'read',
): string {
  if (/knownhosts:|no common algorithm for host key/.test(stderr))
    return "its host key doesn't match the one recorded for it, so nothing was sent to it";
  if (stderr.includes('unable to authenticate'))
    return `the login failed: it refused ${remote.user} with this ${remote.password ? 'password' : 'key'}`;
  if (/permission denied/i.test(stderr))
    return `${remote.user} can't ${access} ${path}`;
  return lastLine(stderr) || 'rclone failed without saying why';
}

const where = (remote: SftpRemote) =>
  `SFTP storage ${remote.user}@${remote.host}:${remote.port}`;

// Fail within seconds, not minutes, when a storage can't be reached.
const FLAGS = [
  '--ask-password=false',
  '--low-level-retries',
  '3',
  '--retries',
  '1',
  '--contimeout',
  '10s',
];

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
}

export class Rclone {
  constructor(private readonly spawn: typeof nodeSpawn = nodeSpawn) {}

  /**
   * Creates a folder under `path` and removes it again: the host key, the
   * login and that `path` is writable. Throws RcloneError saying why not.
   */
  async check(remote: SftpRemote, path: string): Promise<void> {
    const probe = remotePath(
      path,
      `.zillsh-check-${randomBytes(6).toString('hex')}`,
    );
    await this.withRemote(remote, async (config) => {
      for (const command of ['mkdir', 'rmdir']) {
        const ran = await this.run([command, ...config, probe]);
        if (ran.code !== 0)
          throw new RcloneError(
            `Could not reach ${where(remote)}: ${sftpProblem(ran.stderr, remote, path, 'write to')}`,
          );
      }
    });
  }

  /**
   * Deletes the folder <path>/<key> of each key, with the backup's files in
   * it. A folder that isn't there is gone already. Throws RcloneError at the
   * first one the storage refuses.
   */
  async purge(remote: SftpRemote, path: string, keys: string[]) {
    if (!keys.length) return;
    await this.withRemote(remote, async (config) => {
      for (const key of keys) {
        const ran = await this.run(['purge', ...config, remotePath(path, key)]);
        if (ran.code !== 0 && !ran.stderr.includes('directory not found'))
          throw new RcloneError(
            `Could not delete ${key} from ${where(remote)}: ${sftpProblem(ran.stderr, remote, path, 'write to')}`,
          );
      }
    });
  }

  /**
   * Streams the file <path>/<file> to `out`, waiting while `out` is full.
   * `start` is called before the first byte is written, so a storage that
   * fails at once is an error the caller can still answer with. Throws
   * RcloneError when rclone fails; if it had started, `out` is incomplete.
   * When `out` closes first, rclone is stopped.
   */
  async cat(
    remote: SftpRemote,
    path: string,
    file: string,
    out: Writable,
    start: () => void,
  ): Promise<void> {
    await this.withRemote(
      remote,
      (config) =>
        new Promise<void>((resolve, reject) => {
          const child = this.spawn(
            'rclone',
            ['cat', ...config, remotePath(path, file)],
            { stdio: ['ignore', 'pipe', 'pipe'], env: env() },
          );
          let started = false;
          let stderr = '';
          const stop = () => child.kill('SIGKILL');
          child.stdout?.on('data', (chunk: Buffer) => {
            if (!started) {
              started = true;
              start();
            }
            if (!out.write(chunk)) {
              child.stdout?.pause();
              out.once('drain', () => child.stdout?.resume());
            }
          });
          child.stderr?.on('data', (chunk: Buffer) => {
            if (stderr.length < 64 * 1024) stderr += chunk.toString('utf8');
          });
          out.once('close', stop);
          child.on('error', (error) => {
            out.off('close', stop);
            reject(error);
          });
          child.on('close', (code) => {
            out.off('close', stop);
            if (code === 0) {
              if (!started) start(); // an empty file
              resolve();
            } else
              reject(
                new RcloneError(
                  `Could not read ${file} from ${where(remote)}: ${sftpProblem(stderr, remote, path, 'read')}`,
                ),
              );
          });
        }),
    );
  }

  /** Runs `fn` with rclone's --config for the remote, in a private folder removed after. */
  private async withRemote<T>(
    remote: SftpRemote,
    fn: (config: string[]) => Promise<T>,
  ): Promise<T> {
    assertRemote(remote);
    const dir = await mkdtemp(join(tmpdir(), 'zill-rclone-')); // mode 0700
    try {
      await chmod(dir, 0o700);
      await writeFile(join(dir, 'known_hosts'), `${knownHostsLine(remote)}\n`, {
        mode: 0o600,
      });
      let obscured: string | undefined;
      if (remote.password) obscured = await this.obscure(remote.password);
      else
        await writeFile(
          join(dir, 'sftp_key'),
          `${(remote.privateKey as string).trimEnd()}\n`,
          { mode: 0o600 },
        );
      const conf = join(dir, 'rclone.conf');
      await writeFile(conf, rcloneConfig(remote, dir, obscured), {
        mode: 0o600,
      });
      return await fn(['--config', conf, ...FLAGS]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** The password as rclone.conf takes it, from `rclone obscure -` reading its standard input. */
  private async obscure(password: string): Promise<string> {
    const ran = await this.run(['obscure', '-'], password);
    const obscured = ran.stdout.trim();
    if (ran.code !== 0 || !obscured || obscured.includes('\n'))
      throw new RcloneError('rclone could not take the password');
    return obscured;
  }

  private run(args: string[], input?: string): Promise<Ran> {
    return new Promise((resolve, reject) => {
      const child = this.spawn('rclone', args, {
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        env: env(),
      });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < 64 * 1024) stderr += chunk.toString();
      });
      const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
      // An rclone that ends before it has read its input (EPIPE): its `close`
      // says how it went, and this error must not be nobody's.
      child.stdin?.on('error', () => undefined);
      if (input !== undefined) child.stdin?.end(input);
    });
  }
}

/** As the engine's other tools: PATH and HOME only. */
const env = () => ({ PATH: process.env.PATH, HOME: process.env.HOME });
