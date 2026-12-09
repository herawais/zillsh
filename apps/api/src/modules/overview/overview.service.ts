import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { openAlertMessage } from '../monitoring/alerts.service.js';
import type { AlertKind } from '../monitoring/entities.js';
import type { InstanceStatus } from '../projects/entities.js';
import { instanceUsage, toInstanceDto } from '../projects/instance-usage.js';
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

const num = (v: string | number | null) => (v === null ? null : Number(v));

/**
 * What the team's home page shows, in five queries whatever the team's size:
 * attention, production and its usage, servers, counts.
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
      counts: { projects: counts.projects, instances: counts.instances },
    };
  }

  /**
   * Branches whose latest finished build failed, servers whose bootstrap
   * failed, and open alerts: newest first.
   */
  private async attention(teamId: string) {
    const rows: {
      kind: AttentionKind;
      since: Date;
      build_id: string | null;
      project_id: string | null;
      project_name: string | null;
      branch: string | null;
      instance_id: string | null;
      server_id: string | null;
      server_name: string | null;
      total: string;
    }[] = await this.dataSource.query(
      `WITH latest AS (
         -- Finished builds only: a queued or running rebuild keeps the failure listed.
         SELECT DISTINCT ON (bu.branch_id) bu.branch_id, bu.id AS build_id, r.status,
                coalesce(r.finished_at, bu.created_at) AS at
         FROM builds bu
         JOIN runs r ON r.id = bu.run_id
         JOIN branches br ON br.id = bu.branch_id
         JOIN projects p ON p.id = br.project_id
         WHERE p.team_id = $1 AND r.status IN ('success', 'failed')
         ORDER BY bu.branch_id, bu.created_at DESC, bu.id DESC
       ), items AS (
         SELECT 'build.failed' AS kind, l.at AS since, l.build_id, p.id AS project_id,
                p.name AS project_name, br.name AS branch, i.id AS instance_id,
                i.server_id, NULL::varchar AS server_name
         FROM latest l
         JOIN branches br ON br.id = l.branch_id
         JOIN projects p ON p.id = br.project_id
         LEFT JOIN instances i ON i.branch_id = br.id
         WHERE l.status = 'failed'
         UNION ALL
         SELECT 'server.failed',
                coalesce((SELECT max(coalesce(finished_at, created_at)) FROM runs
                          WHERE server_id = s.id AND playbook = 'server_bootstrap'), s.created_at),
                NULL, NULL, NULL, NULL, NULL, s.id, s.name
         FROM servers s
         WHERE s.team_id = $1 AND s.status = 'failed'
         UNION ALL
         SELECT 'alert.' || a.kind, a.opened_at, NULL, NULL, NULL, NULL, NULL, s.id, s.name
         FROM alerts a
         JOIN servers s ON s.id = a.server_id
         WHERE s.team_id = $1 AND a.resolved_at IS NULL
       )
       SELECT *, count(*) OVER () AS total FROM items
       ORDER BY since DESC, kind, project_name, branch, server_name
       LIMIT ${LIMIT}`,
      [teamId],
    );
    const items = rows.map((r): AttentionItemDto => {
      const server = `/teams/${teamId}/servers/${r.server_id}`;
      const [message, link] =
        r.kind === 'build.failed'
          ? [
              `Build of ${r.branch} on ${r.project_name} failed`,
              `/teams/${teamId}/projects/${r.project_id}/builds/${r.build_id}`,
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
        projectId: r.project_id,
        branch: r.branch,
        instanceId: r.instance_id,
        serverId: r.server_id,
      };
    });
    return { attention: items, attentionTotal: Number(rows[0]?.total ?? 0) };
  }

  /** Instances of production branches, by project, with their usage as InstanceDto has it. */
  private async production(teamId: string) {
    const rows: {
      id: string;
      hostname: string;
      status: InstanceStatus;
      server_id: string;
      branch: string;
      project_id: string;
      project_name: string;
      tls: Team['tls'];
      total: string;
    }[] = await this.dataSource.query(
      `SELECT i.id, i.hostname, i.status, i.server_id, br.name AS branch,
              p.id AS project_id, p.name AS project_name, t.tls, count(*) OVER () AS total
       FROM instances i
       JOIN branches br ON br.id = i.branch_id
       JOIN projects p ON p.id = br.project_id
       JOIN teams t ON t.id = p.team_id
       WHERE p.team_id = $1 AND br.stage = 'production'
       ORDER BY p.name, p.id
       LIMIT ${LIMIT}`,
      [teamId],
    );
    const instances = rows.map((r) => ({ ...r, serverId: r.server_id }));
    const usage = await instanceUsage(this.dataSource, instances);
    return {
      production: instances.map((i) => ({
        ...toInstanceDto(i, i.tls, usage.get(i.id)),
        projectId: i.project_id,
        projectName: i.project_name,
        branch: i.branch,
      })),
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
      projects: number;
      instances: number;
      servers: Partial<Record<ServerStatus, number>>;
    }[] = await this.dataSource.query(
      `SELECT
         (SELECT count(*)::int FROM projects WHERE team_id = $1) AS projects,
         (SELECT count(*)::int FROM instances i
          JOIN branches br ON br.id = i.branch_id
          JOIN projects p ON p.id = br.project_id
          WHERE p.team_id = $1) AS instances,
         (SELECT coalesce(json_object_agg(status, n), '{}'::json)
          FROM (SELECT status, count(*)::int AS n FROM servers WHERE team_id = $1 GROUP BY status) s
         ) AS servers`,
      [teamId],
    );
    return row;
  }
}
