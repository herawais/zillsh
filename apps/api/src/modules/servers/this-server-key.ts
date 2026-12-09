// Access to the machine Zillsh runs on ("This server"). The installer prepares
// it with `node dist/cli.js this-server-key`; a team then adds it in the
// dashboard (ThisServerService).
import type { DataSource } from 'typeorm';
import {
  assertHostKey,
  assertPort,
  assertUser,
} from '../../engine/ssh/rules.js';
import type { SshTools } from '../../engine/ssh/ssh-tools.js';
import type { SecretBox } from '../secrets/secret-box.js';
import { Server, ThisServerKey } from './entities.js';

/** How the API container reaches the machine it runs on (compose.prod.yml's extra_hosts). */
export const THIS_SERVER_HOST = 'host.docker.internal';

export interface ThisServerAccess {
  user: string;
  port: number;
  /** A line of the machine's ssh_host_ed25519_key.pub; its comment is dropped. */
  hostKey: string;
}

/**
 * A new key pair for this server, replacing any earlier one, with the given
 * host key trusted. The private key is stored only encrypted. A server a team
 * already added gets the new key too, so it stays reachable once the installer
 * replaces the old key's line. Returns the public key, one authorized_keys line.
 */
export async function prepareThisServer(
  dataSource: DataSource,
  secrets: SecretBox,
  ssh: SshTools,
  access: ThisServerAccess,
): Promise<string> {
  assertUser(access.user);
  assertPort(access.port);
  const hostKey = publicKeyOf(access.hostKey);

  const { privateKey, publicKey } = await ssh.generateKeyPair();
  const key = {
    sshUser: access.user,
    port: access.port,
    privateKey: secrets.encrypt(privateKey),
    publicKey,
    hostKey,
  };
  await dataSource.transaction(async (manager) => {
    await manager.upsert(ThisServerKey, { id: 1, ...key }, ['id']);
    await manager.update(Server, { thisServer: true }, key);
  });
  return publicKey;
}

/** "type base64" from a public key line, once its blob is a key of that type. */
function publicKeyOf(line: string): string {
  const [type = '', blob = ''] = line.trim().split(/\s+/);
  const key = `${type} ${blob}`;
  assertHostKey(key);
  // The blob starts with its own type, as a length-prefixed string.
  const raw = Buffer.from(blob, 'base64');
  const length = raw.length >= 4 ? raw.readUInt32BE(0) : 0;
  if (raw.subarray(4, 4 + length).toString() !== type)
    throw new Error('Invalid host key');
  return key;
}

/** Turns the option off. A server a team added stays, unreachable once its key's line is gone. */
export async function removeThisServer(dataSource: DataSource): Promise<void> {
  await dataSource.getRepository(ThisServerKey).delete({ id: 1 });
}
