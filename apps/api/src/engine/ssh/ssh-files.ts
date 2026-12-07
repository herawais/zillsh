// A private folder holding one server's key and trusted host key for the
// length of one SSH connection, and the options that make ssh use only them.
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Target } from '../ansible/ansible-runner.js';
import { assertHost, assertHostKey, assertPort, assertUser } from './rules.js';

export interface SshFiles {
  /** ssh options and destination, ready to spread before the remote command. */
  args: string[];
  cleanup: () => Promise<void>;
}

export async function sshFiles(
  target: Target,
  extraOptions: string[] = [],
): Promise<SshFiles> {
  assertHost(target.host);
  assertPort(target.port);
  assertUser(target.user);
  assertHostKey(target.hostKey);

  const dir = await mkdtemp(join(tmpdir(), 'zill-ssh-')); // mode 0700
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    await chmod(dir, 0o700);
    const key = join(dir, 'id_key');
    const knownHosts = join(dir, 'known_hosts');
    const pattern =
      target.port === 22 ? target.host : `[${target.host}]:${target.port}`;
    await writeFile(key, target.privateKey.trimEnd() + '\n', { mode: 0o600 });
    await writeFile(knownHosts, `${pattern} ${target.hostKey}\n`, {
      mode: 0o600,
    });
    return {
      args: [
        ...extraOptions,
        '-i',
        key,
        '-p',
        String(target.port),
        '-o',
        `UserKnownHostsFile=${knownHosts}`,
        '-o',
        'StrictHostKeyChecking=yes',
        '-o',
        'IdentitiesOnly=yes',
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=10',
        '--',
        `${target.user}@${target.host}`,
      ],
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/** Quotes one argument for the remote shell. */
export const shellQuote = (arg: string) => `'${arg.replace(/'/g, `'\\''`)}'`;
