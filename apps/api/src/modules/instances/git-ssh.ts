// Lists an attached SSH repository's branches from the control plane: the
// system ssh client runs `git-upload-pack '<path>'` on the git host with the
// repository's deploy key, and the ref advertisement it sends first is read
// up to its flush, then the connection is dropped. No git binary is needed.
// As in the Ansible runner, the key is decrypted into a private temporary
// folder (0700, the file 0600) for this listing only, and the folder is
// deleted however it ends. The key never reaches a log, an error or a
// command line: only its file's path does.
// The address rules are delivery's (monitoring/targets.ts): the host is
// resolved once, private addresses are refused in production, and ssh
// connects to the address checked. At most 10 s in all.
import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DeliveryError,
  PRIVATE_ADDRESS,
  resolveHost,
} from '../monitoring/targets.js';
import { LISTING_TIMEOUT_MS } from './git-http.js';
import {
  type BranchListing,
  type ListingProblem,
  ListingError,
  RefAdvertisement,
} from './git-refs.js';

export interface SshRepository {
  user: string;
  host: string;
  port: number;
  /** As git-upload-pack takes it: `acme/addons.git`, `/srv/git/x.git`, `~me/x.git`. */
  path: string;
}

const SCP_LIKE =
  /^([A-Za-z0-9][A-Za-z0-9._-]*)@([A-Za-z0-9][A-Za-z0-9.-]*):(.+)$/;
const SSH_URL =
  /^ssh:\/\/([A-Za-z0-9][A-Za-z0-9._-]*)@([A-Za-z0-9][A-Za-z0-9.-]*)(?::(\d+))?(\/.+)$/;
/** GIT_URL's path characters: nothing the remote shell would read, inside single quotes. */
const PATH = /^[A-Za-z0-9._~/][A-Za-z0-9._~/-]*$/;

/**
 * Where an SSH repository URL (one GIT_URL accepts) points, as git's own
 * client reads it: `ssh://host/~me/x.git` asks for `~me/x.git`. Null for
 * anything else, a path starting with `-` included.
 */
export function sshRepository(url: string): SshRepository | null {
  let repository: SshRepository;
  const ssh = SSH_URL.exec(url);
  if (ssh) {
    const [, user, host, port, path] = ssh;
    repository = {
      user,
      host,
      port: port ? Number(port) : 22,
      path: path.startsWith('/~') ? path.slice(1) : path,
    };
  } else {
    const scp = SCP_LIKE.exec(url);
    if (!scp) return null;
    const [, user, host, path] = scp;
    repository = { user, host, port: 22, path };
  }
  const { port, path } = repository;
  return PATH.test(path) && port >= 1 && port <= 65535 ? repository : null;
}

/**
 * What a failed listing means, from ssh's exit code and its error output.
 * The output is only matched, never shown: it comes from the git host.
 */
export function sshProblem(
  stderr: string,
  exitCode: number | null,
): ListingProblem {
  if (/Permission denied \(publickey/i.test(stderr)) return 'unreadable';
  if (
    /repository not found|does not appear to be a git repository|could not be found|no such (file|repository)/i.test(
      stderr,
    )
  )
    return 'not_found';
  if (/timed out/i.test(stderr)) return 'timeout';
  // 255: ssh itself failed (a refused or broken connection). Any other code is
  // the remote command's: the session opened, and the repository wasn't there.
  return exitCode === 255 || exitCode === null ? 'unreachable' : 'not_found';
}

const MAX_STDERR = 64 * 1024;

/** Rejects only with a ListingError. */
export async function listSshBranches(
  url: string,
  privateKey: string,
  production: boolean,
  timeoutMs = LISTING_TIMEOUT_MS,
): Promise<BranchListing> {
  const repository = sshRepository(url);
  if (!repository) throw new ListingError('not_found');
  const dir = await mkdtemp(join(tmpdir(), 'zill-git-')); // mode 0700
  let child: ChildProcess | undefined;
  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      child?.kill('SIGKILL');
      reject(new ListingError('timeout'));
    }, timeoutMs);
  });
  const list = async () => {
    await chmod(dir, 0o700);
    const key = join(dir, 'id_key');
    await writeFile(key, privateKey.trimEnd() + '\n', { mode: 0o600 });
    const address = await check(repository.host, production);
    if (timedOut) throw new ListingError('timeout');
    child = nodeSpawn(
      'ssh',
      [
        '-F',
        '/dev/null',
        '-i',
        key,
        '-o',
        'IdentitiesOnly=yes',
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=10',
        // Like the deploy playbook's StrictHostKeyChecking=accept-new, an
        // unknown git host's key is accepted on first contact. The known_hosts
        // file lives in this listing's folder, so every listing is a first
        // contact. Public key authentication signs for this session only, so
        // a host that isn't the real one can't reuse it; and the listing
        // reads branch names, nothing else.
        '-o',
        'StrictHostKeyChecking=accept-new',
        '-o',
        `UserKnownHostsFile=${join(dir, 'known_hosts')}`,
        '-o',
        'GlobalKnownHostsFile=/dev/null',
        '-p',
        String(repository.port),
        '--',
        `${repository.user}@${address}`,
        `git-upload-pack '${repository.path}'`,
      ],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        // Only what ssh needs: the API's own secrets stay out of the child.
        env: { PATH: process.env.PATH, HOME: process.env.HOME },
      },
    );
    return read(child);
  };
  try {
    // A race, as the DNS lookup can't be aborted.
    return await Promise.race([list(), timeout]);
  } finally {
    clearTimeout(timer);
    child?.kill('SIGKILL');
    await rm(dir, { recursive: true, force: true });
  }
}

/** The host, resolved and checked once: the address ssh connects to. */
async function check(host: string, production: boolean): Promise<string> {
  try {
    return await resolveHost(host, production);
  } catch (error) {
    if (error instanceof DeliveryError && error.message === PRIVATE_ADDRESS)
      throw new ListingError('private_address');
    throw new ListingError('not_found'); // no such host
  }
}

/** Reads the advertisement up to the flush that ends the refs, then hangs up. */
function read(child: ChildProcess): Promise<BranchListing> {
  const parser = new RefAdvertisement(false);
  let stderr = '';
  return new Promise((resolve, reject) => {
    child.stdin?.on('error', () => undefined); // ssh may be gone already
    child.stdout?.on('data', (chunk: Buffer) => {
      let done: boolean;
      try {
        done = parser.push(chunk);
      } catch {
        child.kill('SIGKILL');
        return reject(new ListingError('not_found')); // not an advertisement
      }
      if (!done) return;
      // A flush tells git-upload-pack the client wants nothing; then hang up.
      child.stdin?.end('0000');
      child.kill('SIGTERM');
      resolve(parser.listing());
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_STDERR) stderr += chunk.toString('utf8');
    });
    child.on('error', () => reject(new ListingError('unreachable'))); // no ssh
    child.on('close', (code) =>
      reject(new ListingError(sshProblem(stderr, code))),
    );
  });
}
