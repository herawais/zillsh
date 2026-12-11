import type { EntityManager } from 'typeorm';
import { Server } from '../servers/entities.js';
import { conflict } from './conflict.js';

/**
 * Refuses a run on a server in status `new`: one never bootstrapped, or one
 * whose host, port or user was edited since. Nothing runs there until it is
 * scanned, its fingerprint confirmed and a bootstrap queued (the engine also
 * refuses to connect without a trusted host key). Call it in the transaction
 * that inserts the run: the share lock makes a concurrent server edit wait
 * for that transaction, and this wait for the edit.
 */
export async function lockReadyServer(
  manager: EntityManager,
  serverId: string,
): Promise<void> {
  const server = await manager.findOneOrFail(Server, {
    where: { id: serverId },
    lock: { mode: 'pessimistic_read' },
  });
  if (server.status === 'new')
    throw conflict(
      'server_not_ready',
      `Server ${server.name} is not ready: check its connection and bootstrap it first`,
    );
}
