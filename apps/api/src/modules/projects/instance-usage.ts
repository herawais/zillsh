// An instance as InstanceDto shows it, with its memory in use and its last
// backup. Shared by the projects service and the team overview: one query for
// any number of instances.
import type { DataSource } from 'typeorm';
import type { Team } from '../teams/entities.js';
import type { Instance } from './entities.js';

/** Each instance's systemd MemoryMax, 2 GB (open decision 19). */
export const MEMORY_LIMIT = 2147483648;

interface Usage {
  memoryUsed: number | null;
  lastBackupAt: Date | null;
}

/**
 * Each instance's memory in use, the latest reading of the last 5 minutes, and
 * its latest successful backup, by instance id.
 */
export async function instanceUsage(
  dataSource: DataSource,
  instances: Pick<Instance, 'id' | 'serverId'>[],
): Promise<Map<string, Usage>> {
  const rows: {
    id: string;
    memory_used: string | null;
    last_backup_at: Date | null;
  }[] = await dataSource.query(
    `SELECT i.id,
         (SELECT memory_used FROM metrics
          WHERE server_id = i.server_id AND instance_id = i.id AND at > now() - interval '5 minutes'
          ORDER BY at DESC LIMIT 1) AS memory_used,
         (SELECT max(created_at) FROM backups
          WHERE instance_id = i.id AND status = 'success') AS last_backup_at
     FROM unnest($1::varchar[], $2::uuid[]) AS i (id, server_id)`,
    [instances.map((i) => i.id), instances.map((i) => i.serverId)],
  );
  return new Map(
    rows.map((r) => [
      r.id,
      {
        memoryUsed: r.memory_used === null ? null : Number(r.memory_used),
        lastBackupAt: r.last_backup_at,
      },
    ]),
  );
}

/** An InstanceDto as a plain object, so larger DTOs can spread it. */
export const toInstanceDto = (
  instance: Pick<Instance, 'id' | 'hostname' | 'status' | 'serverId'>,
  tls: Team['tls'],
  usage: Usage | undefined,
) => ({
  id: instance.id,
  hostname: instance.hostname,
  url: `${tls === 'letsencrypt' ? 'https' : 'http'}://${instance.hostname}`,
  status: instance.status,
  serverId: instance.serverId,
  memoryUsed: usage?.memoryUsed ?? null,
  memoryLimit: MEMORY_LIMIT,
  lastBackupAt: usage?.lastBackupAt ?? null,
});
