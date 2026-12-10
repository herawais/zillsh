import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { openAlertMessage } from '../monitoring/alerts.service.js';
import type { AlertKind } from '../monitoring/entities.js';
import type { InstanceStatus, OdooVersion } from '../instances/entities.js';
import { instanceUsage } from '../instances/usage.js';
import {
  instanceLink,
  storageHost,
  toInstanceDto,
  updateLink,
} from '../instances/views.js';
import type { ServerStatus } from '../servers/entities.js';
import type { Team } from '../teams/entities.js';
import type {
  AttentionItemDto,
  AttentionKind,
  OverviewDto,
  ServerStatusCountsDto,
} from './dto.js';

/** Rows in each list; the totals count them all. */
const LIMIT = 25;
/** A production instance whose last successful backup is older is overdue: a day, and the hourly schedule's slack. */
const BACKUP_DUE = "interval '26 hours'";

const num = (v: string | number | null) => (v === null ? null : Number(v));

/**
 * What the team's home page shows, in a handful of queries whatever the
 * team's size: attention, production and its usage, servers, counts.
 */
@Injectable()
export class OverviewService {
  constructor(private readonly dataSource: DataSource) {}

  async get(teamId: string): Promise<OverviewDto> {
    const [attention, production, servers, counts] = await Promise.all([
      this.attention(teamId),
      this.production(teamId),
      this.servers(teamId),
      this.counts(teamId),
    ]);
    const byStatus: ServerStatusCountsDto = {
      new: 0,
      bootstrapping: 0,
      ready: 0,
      unreachable: 0,
      failed: 0,
      ...counts.servers,
    };
    return {
      ...attention,
      ...production,
      servers,
      serversTotal: Object.values(byStatus).reduce((a, b) => a + b, 0),
      serversByStatus: byStatus,
      counts: {
        instances: counts.instances,
        production: counts.production,
        productionBackedUp: counts.production_backed_up,
      },
    };
  }

  /**
   * Instances whose latest finished update failed, other failed instances (a
   * failed removal or restore), production instances whose backup is overdue,
   * servers whose bootstrap failed, and open alerts: newest first.
   */
  private async attention(teamId: string) {
    const rows: {
      kind: AttentionKind;
      since: Date;
      update_id: string | null;
      instance_id: string | null;
      instance_name: string | null;
      server_id: string | null;
      server_name: string | null;
      total: string;
    }[] = await this.dataSource.query(
      `WITH latest AS (
         -- Finished updates only: a queued or running one keeps the failure listed.
         SELECT DISTINCT ON (u.instance_id) u.instance_id, u.id AS update_id, r.status,
                coalesce(r.finished_at, u.created_at) AS at
         FROM updates u
         JOIN runs r ON r.id = u.run_id
         JOIN instances i ON i.id = u.instance_id
         WHERE i.team_id = $1 AND r.status IN ('success', 'failed')
         ORDER BY u.instance_id, u.created_at DESC, u.id DESC
       ), items AS (
         SELECT 'update.failed' AS kind, l.at AS since, l.update_id, i.id AS instance_id,
                i.name AS instance_name, i.server_id, NULL::varchar AS server_name
         FROM latest l
         JOIN instances i ON i.id = l.instance_id
         WHERE l.status = 'failed'
         UNION ALL
         SELECT 'instance.failed',
                coalesce((SELECT max(a.created_at) FROM activities a
                          WHERE a.instance_id = i.id
                            AND a.kind IN ('instance.removal_failed', 'restore.failed')), i.created_at),
                NULL, i.id, i.name, i.server_id, NULL
         FROM instances i
         WHERE i.team_id = $1 AND i.status = 'failed'
           AND NOT EXISTS (SELECT 1 FROM latest l WHERE l.instance_id = i.id AND l.status = 'failed')
         UNION ALL
         SELECT 'backup.overdue', b.last + ${BACKUP_DUE}, NULL, b.id, b.name, b.server_id, NULL
         FROM (SELECT i.id, i.name, i.server_id,
                      coalesce((SELECT max(created_at) FROM backups
                                WHERE instance_id = i.id AND status = 'success'), i.created_at) AS last
               FROM instances i
               WHERE i.team_id = $1 AND i.production AND i.current_update_id IS NOT NULL) b
         WHERE b.last < now() - ${BACKUP_DUE}
         UNION ALL
         SELECT 'server.failed',
                coalesce((SELECT max(coalesce(finished_at, created_at)) FROM runs
                          WHERE server_id = s.id AND playbook = 'server_bootstrap'), s.created_at),
                NULL, NULL, NULL, s.id, s.name
         FROM servers s
         WHERE s.team_id = $1 AND s.status = 'failed'
         UNION ALL
         SELECT 'alert.' || a.kind, a.opened_at, NULL, NULL, NULL, s.id, s.name
         FROM alerts a
         JOIN servers s ON s.id = a.server_id
         WHERE s.team_id = $1 AND a.resolved_at IS NULL
       )
       SELECT *, count(*) OVER () AS total FROM items
       ORDER BY since DESC, kind, instance_name, server_name
       LIMIT ${LIMIT}`,
      [teamId],
    );
    const items = rows.map((r): AttentionItemDto => {
      const server = `/teams/${teamId}/servers/${r.server_id}`;
      const instance = r.instance_id as string;
      const [message, link] =
        r.kind === 'update.failed'
          ? [
              `Update of ${r.instance_name} failed`,
              updateLink(teamId, instance, r.update_id as string),
            ]
          : r.kind === 'instance.failed'
            ? [
                `Instance ${r.instance_name} failed`,
                instanceLink(teamId, instance),
              ]
            : r.kind === 'backup.overdue'
              ? [
                  `No backup of ${r.instance_name} in the last 26 hours`,
                  `${instanceLink(teamId, instance)}/backups`,
                ]
              : r.kind === 'server.failed'
                ? [`Bootstrap of server ${r.server_name} failed`, server]
                : [
                    openAlertMessage(
                      r.kind.slice('alert.'.length) as AlertKind,
                      r.server_name as string,
                    ),
                    server,
                  ];
      return {
        kind: r.kind,
        message,
        since: r.since,
        link,
        instanceId: r.instance_id,
        serverId: r.server_id,
      };
    });
    return { attention: items, attentionTotal: Number(rows[0]?.total ?? 0) };
  }

  /** The production instances, by name, with their cards: one query, then their usage. */
  private async production(teamId: string) {
    const rows: {
      id: string;
      name: string;
      status: InstanceStatus;
      production: boolean;
      server_id: string;
      server_name: string;
      odoo_version: OdooVersion;
      domain: string | null;
      hostname: string;
      created_at: Date;
      tls: Team['tls'];
      endpoint: string | null;
      total: string;
    }[] = await this.dataSource.query(
      `SELECT i.id, i.name, i.status, i.production, i.server_id, s.name AS server_name,
              i.odoo_version, i.domain, i.hostname, i.created_at, t.tls,
              (SELECT endpoint FROM backup_storages WHERE team_id = t.id) AS endpoint,
              count(*) OVER () AS total
       FROM instances i
       JOIN servers s ON s.id = i.server_id
       JOIN teams t ON t.id = i.team_id
       WHERE i.team_id = $1 AND i.production
       ORDER BY i.name
       LIMIT ${LIMIT}`,
      [teamId],
    );
    const instances = rows.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      production: r.production,
      serverId: r.server_id,
      odooVersion: r.odoo_version,
      domain: r.domain,
      hostname: r.hostname,
      createdAt: r.created_at,
    }));
    const usage = await instanceUsage(this.dataSource, instances);
    return {
      production: instances.map((i, n) =>
        toInstanceDto(
          i,
          rows[n].server_name,
          rows[n].tls,
          usage.get(i.id),
          storageHost(rows[n].endpoint),
        ),
      ),
      productionTotal: Number(rows[0]?.total ?? 0),
    };
  }

  /** Servers by name, each with its latest server reading of the last 5 minutes. */
  private async servers(teamId: string) {
    const rows: {
      id: string;
      name: string;
      status: ServerStatus;
      at: Date | null;
      load1: number | null;
      memory_used: string | null;
      memory_total: string | null;
      disk_used: string | null;
      disk_total: string | null;
    }[] = await this.dataSource.query(
      `SELECT s.id, s.name, s.status, m.at, m.load1, m.memory_used, m.memory_total,
              m.disk_used, m.disk_total
       FROM servers s
       LEFT JOIN LATERAL (
         SELECT at, load1, memory_used, memory_total, disk_used, disk_total FROM metrics
         WHERE server_id = s.id AND instance_id IS NULL AND at > now() - interval '5 minutes'
         ORDER BY at DESC LIMIT 1
       ) m ON true
       WHERE s.team_id = $1
       ORDER BY s.name, s.id
       LIMIT ${LIMIT}`,
      [teamId],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      readingAt: r.at,
      load1: num(r.load1),
      memoryUsed: num(r.memory_used),
      memoryTotal: num(r.memory_total),
      diskUsed: num(r.disk_used),
      diskTotal: num(r.disk_total),
    }));
  }

  private async counts(teamId: string) {
    const [row]: {
      instances: number;
      production: number;
      production_backed_up: number;
      servers: Partial<Record<ServerStatus, number>>;
    }[] = await this.dataSource.query(
      `SELECT
         (SELECT count(*)::int FROM instances WHERE team_id = $1) AS instances,
         (SELECT count(*)::int FROM instances WHERE team_id = $1 AND production) AS production,
         (SELECT count(*)::int FROM instances i WHERE i.team_id = $1 AND i.production
            AND EXISTS (SELECT 1 FROM backups b WHERE b.instance_id = i.id AND b.status = 'success'
                          AND b.created_at > now() - ${BACKUP_DUE})) AS production_backed_up,
         (SELECT coalesce(json_object_agg(status, n), '{}'::json)
          FROM (SELECT status, count(*)::int AS n FROM servers WHERE team_id = $1 GROUP BY status) s
         ) AS servers`,
      [teamId],
    );
    return row;
  }
}
