import type { SecretBox } from '../../modules/secrets/secret-box.js';
import type { Server } from '../../modules/servers/entities.js';
import type { Target } from '../ansible/ansible-runner.js';

/** How to reach a server: its trusted host key, and its key decrypted in memory only. */
export function serverTarget(server: Server, secrets: SecretBox): Target {
  if (!server.hostKey)
    throw new Error("the server's host key is not trusted yet");
  return {
    host: server.host,
    port: server.port,
    user: server.sshUser,
    privateKey: secrets.decrypt(server.privateKey),
    hostKey: server.hostKey,
  };
}
