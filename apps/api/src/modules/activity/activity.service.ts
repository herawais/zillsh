// Records what happened and pushes it, with lighter change signals, to the
// team's open streams. The engine calls it too (a contract: api writes it,
// engine reads it).
import { Injectable, Logger } from '@nestjs/common';
import { DataSource, LessThan } from 'typeorm';
import { contains, type Page, paging } from '../../common/pagination.js';
import { Activity } from './activity.entity.js';
import type { ActivityDto, ActivityQueryDto } from './dto.js';
import type { ActivityKind, Change, LiveEvent } from './kinds.js';
import { LiveEvents } from './live-events.js';

/** A replay sends at most this many rows; beyond that, the page reloads instead. */
export const REPLAY_LIMIT = 500;

export interface ActivityInput {
  teamId: string;
  kind: ActivityKind;
  /** Short, from names every member can see. Never a secret or log text. */
  message: string;
  link?: string | null;
  projectId?: string | null;
  branch?: string | null;
  instanceId?: string | null;
  relatedInstanceId?: string | null;
  serverId?: string | null;
  actorId?: string | null;
}

interface ActivityRow {
  id: string;
  kind: ActivityKind;
  message: string;
  link: string | null;
  project_id: string | null;
  branch: string | null;
  instance_id: string | null;
  related_instance_id: string | null;
  server_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  created_at: Date;
}

const toActivity = (r: ActivityRow): ActivityDto => ({
  id: r.id,
  kind: r.kind,
  message: r.message,
  link: r.link,
  projectId: r.project_id,
  branch: r.branch,
  instanceId: r.instance_id,
  relatedInstanceId: r.related_instance_id,
  serverId: r.server_id,
  actor:
    r.actor_id && r.actor_name !== null
      ? { id: r.actor_id, name: r.actor_name }
      : null,
  createdAt: r.created_at,
});

const SELECT = `SELECT a.*, u.name AS actor_name FROM activities a LEFT JOIN users u ON u.id = a.actor_id`;
/** Server-level rows: about the server itself (alerts, bootstrap), not a project or instance. */
const SERVER_LEVEL = (server: string) =>
  `(a.server_id = ${server} AND a.instance_id IS NULL AND a.project_id IS NULL)`;

@Injectable()
export class ActivityService {
  private readonly logger = new Logger(ActivityService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly live: LiveEvents,
  ) {}

  /** Inserts the row, then pushes it to the team's streams. Throws only if the insert fails. */
  async record(input: ActivityInput): Promise<ActivityDto> {
    const [row] = (await this.dataSource.query(
      `WITH a AS (
         INSERT INTO activities (team_id, kind, message, link, project_id, branch,
                                 instance_id, related_instance_id, server_id, actor_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *)
       SELECT a.*, u.name AS actor_name FROM a LEFT JOIN users u ON u.id = a.actor_id`,
      [
        input.teamId,
        input.kind,
        input.message.slice(0, 500),
        input.link ?? null,
        input.projectId ?? null,
        input.branch ?? null,
        input.instanceId ?? null,
        input.relatedInstanceId ?? null,
        input.serverId ?? null,
        input.actorId ?? null,
      ],
    )) as ActivityRow[];
    const activity = toActivity(row);
    await this.publish(input.teamId, { type: 'activity', activity });
    return activity;
  }

  /** Says something the team's pages show changed. Not stored, never replayed. */
  async changed(teamId: string, change: Change): Promise<void> {
    await this.publish(teamId, {
      type: 'changed',
      kind: change.kind,
      id: change.id,
      ...(change.projectId ? { projectId: change.projectId } : {}),
    });
  }

  /**
   * Newest first; `q` searches the message. Every filter stays inside the team.
   * The total counts every row the filters (`before` included) match.
   */
  async list(
    teamId: string,
    filter: ActivityQueryDto = {},
  ): Promise<Page<ActivityDto>> {
    const params: unknown[] = [teamId];
    const param = (value: unknown) => `$${params.push(value)}`;
    const where = ['a.team_id = $1'];
    if (filter.projectId) {
      const p = param(filter.projectId);
      where.push(
        `(a.project_id = ${p} OR ${SERVER_LEVEL(
          `(SELECT server_id FROM projects WHERE id = ${p} AND team_id = $1)`,
        )})`,
      );
    }
    if (filter.instanceId) {
      const id = param(filter.instanceId);
      where.push(
        `(a.instance_id = ${id} OR a.related_instance_id = ${id} OR ${SERVER_LEVEL(
          `(SELECT i.server_id FROM instances i JOIN servers s ON s.id = i.server_id
            WHERE i.id = ${id} AND s.team_id = $1)`,
        )})`,
      );
    }
    if (filter.before) where.push(`a.id < ${param(filter.before)}`);
    if (filter.kind)
      where.push(
        filter.kind.includes('.')
          ? `a.kind = ${param(filter.kind)}`
          : `a.kind LIKE ${param(`${filter.kind}.%`)}`,
      );
    if (filter.q) where.push(`a.message ILIKE ${param(contains(filter.q))}`);
    const matching = `WHERE ${where.join(' AND ')}`;
    const [{ total }] = (await this.dataSource.query(
      `SELECT count(*)::int AS total FROM activities a ${matching}`,
      params,
    )) as { total: number }[];
    const { take, skip } = paging(filter);
    const rows = (await this.dataSource.query(
      `${SELECT} ${matching} ORDER BY a.id DESC LIMIT ${param(take)} OFFSET ${param(filter.before ? 0 : skip)}`,
      params,
    )) as ActivityRow[];
    return { rows: rows.map(toActivity), total };
  }

  /** The team's rows after `afterId`, oldest first, or 'reset' when more than 500 were missed. */
  async replay(
    teamId: string,
    afterId: string,
  ): Promise<ActivityDto[] | 'reset'> {
    const rows = (await this.dataSource.query(
      `${SELECT} WHERE a.team_id = $1 AND a.id > $2 ORDER BY a.id LIMIT $3`,
      [teamId, afterId, REPLAY_LIMIT + 1],
    )) as ActivityRow[];
    return rows.length > REPLAY_LIMIT ? 'reset' : rows.map(toActivity);
  }

  /** The team's newest activity id, or '0' before its first. */
  async head(teamId: string): Promise<string> {
    const [row] = (await this.dataSource.query(
      'SELECT COALESCE(max(id), 0)::text AS id FROM activities WHERE team_id = $1',
      [teamId],
    )) as { id: string }[];
    return row.id;
  }

  /** Deletes activity older than `days`. The engine's daily job calls it. */
  async prune(days = 90): Promise<number> {
    const { affected } = await this.dataSource.manager.delete(Activity, {
      createdAt: LessThan(new Date(Date.now() - days * 86_400_000)),
    });
    return affected ?? 0;
  }

  // A lost push only costs a live update: the row is stored and the page catches up.
  private async publish(teamId: string, event: LiveEvent) {
    await this.live
      .publish(teamId, event)
      .catch((error: unknown) =>
        this.logger.warn(`Could not publish a live event: ${String(error)}`),
      );
  }
}
