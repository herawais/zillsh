import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ActivityService } from '../activity/activity.service.js';
import type { InstanceStatus, OdooVersion } from '../instances/entities.js';
import { instanceUsage } from '../instances/usage.js';
import { instanceLink, toInstanceDto, updateLink } from '../instances/views.js';
import { openAlertMessage } from '../monitoring/alerts.service.js';
import type { AlertKind } from '../monitoring/entities.js';
import type { Server, ServerKind } from '../servers/entities.js';
import type { Team } from '../teams/entities.js';
import type {
  AttentionItemDto,
  AttentionKind,
  OverviewDto,
  OverviewTilesDto,
  ServerSeriesDto,
  UpdatesDayDto,
} from './dto.js';

/** Rows in each list; the totals count them all. */
const LIMIT = 25;
/** A production instance whose last successful backup is older is overdue: a day, and the hourly schedule's slack. */
export const BACKUP_DUE = "interval '26 hours'";
/** The server charts: 96 buckets of 15 minutes, the last one the current bucket. */
export const BUCKET = "interval '15 minutes'";
export const BUCKETS = 96;
/** The updates chart: this many days in UTC, today the last. */
export const DAYS = 14;
/** The recent activity beside what needs attention. */
const ACTIVITY = 10;

/**
 * Everything the team's Overview dashboard shows, in one call: the tiles, the
 * two charts, what needs attention, recent activity and the production
 * instances. A fixed number of queries whatever the team's size; counting and
 * bucketing happen in Postgres.
 */
@Injectable()
export class OverviewService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly activity: ActivityService,
  ) {}

  async get(teamId: string): Promise<OverviewDto> {
    const [
      tiles,
      serverSeries,
      updatesPerDay,
      attention,
      activity,
      production,
    ] = await Promise.all([
      this.tiles(teamId),
      this.serverSeries(teamId),
      this.updatesPerDay(teamId),
      this.attention(teamId),
      this.activity.recent(teamId, ACTIVITY),
      this.production(teamId),
    ]);
    return {
      tiles,
      serverSeries,
      updatesPerDay,
      ...attention,
      activity,
      ...production,
    };
  }

  /** The five stat tiles' numbers, in one query. */
  async tiles(teamId: string): Promise<OverviewTilesDto> {
    const [row]: OverviewTilesDto[] = await this.dataSource.query(
      `SELECT
         (SELECT json_build_object(
                   'running', count(*) FILTER (WHERE status = 'running'),
                   'total', count(*),
                   'failed', count(*) FILTER (WHERE status = 'failed'))
          FROM instances WHERE team_id = $1) AS instances,
         (SELECT json_build_object(
                   'ready', count(*) FILTER (WHERE status = 'ready'),
                   'total', count(*),
                   'unreachable', count(*) FILTER (WHERE status = 'unreachable'))
          FROM servers WHERE team_id = $1) AS servers,
         (SELECT json_build_object(
                   'backedUp', count(*) FILTER (WHERE p.last > now() - ${BACKUP_DUE}),
                   'total', count(*),
                   'overdue', count(*) FILTER (WHERE p.current_update_id IS NOT NULL
                                                 AND coalesce(p.last, p.created_at) < now() - ${BACKUP_DUE}))
          FROM (SELECT i.created_at, i.current_update_id,
                       (SELECT max(b.created_at) FROM backups b
                        WHERE b.instance_id = i.id AND b.status = 'success') AS last
                FROM instances i
                WHERE i.team_id = $1 AND i.production) p) AS backups,
         (SELECT json_build_object(
                   'open', count(*) FILTER (WHERE a.resolved_at IS NULL),
                   'raised', count(*) FILTER (WHERE a.opened_at > now() - interval '24 hours'))
          FROM alerts a JOIN servers s ON s.id = a.server_id
          WHERE s.team_id = $1
            AND (a.resolved_at IS NULL OR a.opened_at > now() - interval '24 hours')) AS alerts,
         (SELECT json_build_object(
                   'total', count(*),
                   'failed', count(*) FILTER (WHERE r.status = 'failed'))
          FROM updates u
          JOIN runs r ON r.id = u.run_id
          JOIN instances i ON i.id = u.instance_id
          WHERE i.team_id = $1 AND u.created_at > now() - interval '7 days') AS updates`,
      [teamId],
    );
    return row;
  }

  /**
   * Each server with a reading in the last 24 hours, in the order they were
   * added: CPU % and memory % averaged into 15-minute buckets, every bucket
   * listed, null where it has no reading.
   */
  async serverSeries(teamId: string): Promise<ServerSeriesDto[]> {
    const rows: {
      id: string;
      name: string;
      points: { t: string; cpu: number | null; memory: number | null }[];
    }[] = await this.dataSource.query(
      `WITH span AS (
         SELECT date_bin(${BUCKET}, now(), timestamptz 'epoch') - ${BUCKET} * ${BUCKETS - 1} AS first,
                date_bin(${BUCKET}, now(), timestamptz 'epoch') AS last
       ), readings AS (
         SELECT m.server_id,
                date_bin(${BUCKET}, m.at, timestamptz 'epoch') AS t,
                -- least() skips nulls: a missing load or CPU count must stay null.
                avg(CASE WHEN m.load1 IS NOT NULL AND m.cpu_count > 0
                         THEN least(m.load1::float8 / m.cpu_count, 1) END) * 100 AS cpu,
                avg(m.memory_used::float8 / nullif(m.memory_total, 0)) * 100 AS memory
         FROM metrics m
         JOIN servers s ON s.id = m.server_id
         WHERE s.team_id = $1 AND m.instance_id IS NULL AND m.at >= (SELECT first FROM span)
         GROUP BY 1, 2
       )
       SELECT s.id, s.name,
              json_agg(json_build_object(
                't', b.t,
                'cpu', round(r.cpu::numeric, 1),
                'memory', round(r.memory::numeric, 1)) ORDER BY b.t) AS points
       FROM servers s
       CROSS JOIN span
       CROSS JOIN LATERAL generate_series(span.first, span.last, ${BUCKET}) AS b (t)
       LEFT JOIN readings r ON r.server_id = s.id AND r.t = b.t
       WHERE s.team_id = $1 AND EXISTS (SELECT 1 FROM readings WHERE server_id = s.id)
       GROUP BY s.id, s.name, s.created_at
       ORDER BY s.created_at, s.id`,
      [teamId],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      points: r.points.map((p) => ({
        t: new Date(p.t),
        cpu: p.cpu === null ? null : Number(p.cpu),
        memory: p.memory === null ? null : Number(p.memory),
      })),
    }));
  }

  /** The last 14 days in UTC, today last: updates queued each day that succeeded or failed. */
  async updatesPerDay(teamId: string): Promise<UpdatesDayDto[]> {
    return this.dataSource.query(
      `WITH today AS (SELECT (now() AT TIME ZONE 'UTC')::date AS d),
       done AS (
         SELECT (u.created_at AT TIME ZONE 'UTC')::date AS day, r.status
         FROM updates u
         JOIN runs r ON r.id = u.run_id
         JOIN instances i ON i.id = u.instance_id
         WHERE i.team_id = $1 AND r.status IN ('success', 'failed')
           AND u.created_at >= ((SELECT d FROM today) - ${DAYS - 1})::timestamp AT TIME ZONE 'UTC'
       )
       SELECT to_char(g.day, 'YYYY-MM-DD') AS day,
              count(done.status) FILTER (WHERE done.status = 'success')::int AS succeeded,
              count(done.status) FILTER (WHERE done.status = 'failed')::int AS failed
       FROM today
       CROSS JOIN LATERAL generate_series(today.d - ${DAYS - 1}, today.d, interval '1 day') AS g (day)
       LEFT JOIN done ON done.day = g.day::date
       GROUP BY g.day
       ORDER BY g.day`,
      [teamId],
    );
  }

  /**
   * Instances whose latest finished update failed, other failed instances (a
   * failed removal or restore), production instances whose backup is overdue,
   * servers whose bootstrap failed, and open alerts: newest first.
   */
  async attention(teamId: string) {
    const rows: {
      kind: AttentionKind;
      since: Date;
      update_id: string | null;
      instance_id: string | null;
      instance_name: string | null;
      server_id: string | null;
      server_name: string | null;
      server_kind: ServerKind | null;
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
                          WHERE server_id = s.id AND playbook IN ('server_bootstrap', 'cluster_check')), s.created_at),
                NULL, NULL, NULL, s.id, s.name
         FROM servers s
         WHERE s.team_id = $1 AND s.status = 'failed'
         UNION ALL
         SELECT 'alert.' || a.kind, a.opened_at, NULL, NULL, NULL, s.id, s.name
         FROM alerts a
         JOIN servers s ON s.id = a.server_id
         WHERE s.team_id = $1 AND a.resolved_at IS NULL
       )
       SELECT *, count(*) OVER () AS total,
              (SELECT kind FROM servers WHERE id = items.server_id) AS server_kind
       FROM items
       ORDER BY since DESC, kind, instance_name, server_name
       LIMIT ${LIMIT}`,
      [teamId],
    );
    const items = rows.map((r): AttentionItemDto => {
      const server = `/teams/${teamId}/servers/${r.server_id}`;
      const instance = r.instance_id as string;
      const [details, link] =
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
                ? [
                    r.server_kind === 'cluster'
                      ? `Check of cluster ${r.server_name} failed`
                      : `Bootstrap of server ${r.server_name} failed`,
                    server,
                  ]
                : [
                    openAlertMessage(
                      r.kind.slice('alert.'.length) as AlertKind,
                      r.server_name as string,
                    ),
                    server,
                  ];
      return {
        kind: r.kind,
        details,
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
      server_kind: ServerKind;
      server_facts: Server['facts'];
      odoo_version: OdooVersion;
      domain: string | null;
      hostname: string;
      created_at: Date;
      tls: Team['tls'];
      total: string;
    }[] = await this.dataSource.query(
      `SELECT i.id, i.name, i.status, i.production, i.server_id, s.name AS server_name, s.kind AS server_kind, s.facts AS server_facts,
              i.odoo_version, i.domain, i.hostname, i.created_at, t.tls,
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
          {
            name: rows[n].server_name,
            kind: rows[n].server_kind,
            facts: rows[n].server_facts,
          },
          rows[n].tls,
          usage.get(i.id),
        ),
      ),
      productionTotal: Number(rows[0]?.total ?? 0),
    };
  }
}
