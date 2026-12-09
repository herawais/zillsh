// Raises notifications. The engine calls this when runs fail, servers stop
// or start answering, and after each metrics collection (a contract: api
// writes it, engine reads it).
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  NOTIFICATION_DELIVER,
  type NotificationDeliverJob,
} from '../../engine/jobs.js';
import { ActivityService } from '../activity/activity.service.js';
import { Team } from '../teams/entities.js';
import { type AlertKind, Notification, type Severity } from './entities.js';

/** Fraction of disk or memory above which a server is in trouble. */
const HIGH = 0.9;
/** Consecutive readings above HIGH before an alert opens. */
const READINGS = 3;

/** What an open alert says: in its notification, its activity and the team overview. */
export const openAlertMessage = (kind: AlertKind, server: string) =>
  kind === 'unreachable'
    ? `Server ${server} does not answer`
    : `Server ${server} is using over 90 % of its ${kind}`;

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly activity: ActivityService,
  ) {}

  /** A run ended failed: a build, a bootstrap, a removal, a backup. */
  async runFailed(runId: string): Promise<void> {
    const [row] = (await this.dataSource.query(
      `SELECT r.playbook, s.id AS server_id, s.name AS server, s.team_id,
              b.id AS build_id, br.name AS branch, p.id AS project_id, p.name AS project
       FROM runs r JOIN servers s ON s.id = r.server_id
       LEFT JOIN builds b ON b.run_id = r.id
       LEFT JOIN branches br ON br.id = b.branch_id
       LEFT JOIN projects p ON p.id = br.project_id
       WHERE r.id = $1`,
      [runId],
    )) as {
      playbook: string;
      server_id: string;
      server: string;
      team_id: string;
      build_id: string | null;
      branch: string | null;
      project_id: string | null;
      project: string | null;
    }[];
    if (!row) return;
    const what: Record<string, string> = {
      server_bootstrap: `Bootstrap of server ${row.server} failed`,
      instance_deploy: `Build of ${row.branch} on ${row.project} failed`,
      instance_remove: `Removing the instance of ${row.branch ?? 'a branch'} failed`,
      instance_backup: `Backup on server ${row.server} failed`,
      instance_restore: `Restore on server ${row.server} failed`,
    };
    const link =
      row.build_id && row.project_id
        ? `/teams/${row.team_id}/projects/${row.project_id}/builds/${row.build_id}`
        : `/teams/${row.team_id}/servers/${row.server_id}`;
    await this.notify(
      row.team_id,
      'run_failed',
      'warning',
      what[row.playbook] ?? `A run on ${row.server} failed`,
      link,
    );
  }

  /** A server stopped answering, or answers again. */
  async reachability(serverId: string, reachable: boolean): Promise<void> {
    await this.toggle(serverId, 'unreachable', !reachable, (name) =>
      reachable
        ? `Server ${name} answers again`
        : openAlertMessage('unreachable', name),
    );
  }

  /** After a collection: disk or memory above 90 % three times running, or back below. */
  async evaluateUsage(serverId: string): Promise<void> {
    const readings = (await this.dataSource.query(
      `SELECT memory_used, memory_total, disk_used, disk_total FROM metrics
       WHERE server_id = $1 AND instance_id IS NULL ORDER BY at DESC LIMIT $2`,
      [serverId, READINGS],
    )) as {
      memory_used: string;
      memory_total: string;
      disk_used: string;
      disk_total: string;
    }[];
    if (!readings.length) return;
    const share = (
      r: (typeof readings)[number],
      used: 'memory_used' | 'disk_used',
      total: 'memory_total' | 'disk_total',
    ) => Number(r[used]) / Number(r[total]);
    for (const [kind, used, total, label] of [
      ['disk', 'disk_used', 'disk_total', 'disk'],
      ['memory', 'memory_used', 'memory_total', 'memory'],
    ] as const) {
      const high =
        readings.length === READINGS &&
        readings.every((r) => share(r, used, total) > HIGH);
      const low = share(readings[0], used, total) <= HIGH;
      if (high || low)
        await this.toggle(serverId, kind, high, (name) =>
          high
            ? openAlertMessage(kind, name)
            : `Server ${name} is back under 90 % of its ${label}`,
        );
    }
  }

  /** Records a notification and queues its webhook delivery when the team has one. */
  async notify(
    teamId: string,
    kind: string,
    severity: Severity,
    message: string,
    link: string | null,
  ) {
    const notification = await this.dataSource.manager.save(
      this.dataSource.manager.create(Notification, {
        teamId,
        kind,
        severity,
        message: message.slice(0, 500),
        link,
      }),
    );
    await this.activity.changed(teamId, {
      kind: 'notification',
      id: notification.id,
    });
    const team = await this.dataSource.manager.findOneBy(Team, { id: teamId });
    if (team?.webhookUrl) {
      const job: NotificationDeliverJob = { notificationId: notification.id };
      await this.queue
        .add(NOTIFICATION_DELIVER, job, {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        })
        .catch((error: unknown) =>
          this.logger.warn(
            `Could not queue a webhook delivery: ${String(error)}`,
          ),
        );
    }
    return notification;
  }

  /** Opens or resolves one alert, notifying only when its state changes. */
  private async toggle(
    serverId: string,
    kind: AlertKind,
    open: boolean,
    message: (server: string) => string,
  ) {
    const [server] = (await this.dataSource.query(
      'SELECT name, team_id FROM servers WHERE id = $1',
      [serverId],
    )) as {
      name: string;
      team_id: string;
    }[];
    if (!server) return;
    let changed: boolean;
    if (open) {
      // UQ_alerts_open makes this a no-op while one is already open.
      const inserted: unknown[] = await this.dataSource.query(
        `INSERT INTO alerts (server_id, kind) VALUES ($1, $2)
         ON CONFLICT (server_id, kind) WHERE resolved_at IS NULL DO NOTHING RETURNING id`,
        [serverId, kind],
      );
      changed = inserted.length > 0;
    } else {
      const [, count]: [unknown[], number] = await this.dataSource.query(
        `UPDATE alerts SET resolved_at = now() WHERE server_id = $1 AND kind = $2 AND resolved_at IS NULL RETURNING id`,
        [serverId, kind],
      );
      changed = count > 0;
    }
    if (!changed) return;
    await this.notify(
      server.team_id,
      open
        ? `${kind === 'unreachable' ? 'server_unreachable' : `${kind}_high`}`
        : `${kind}_resolved`,
      open ? (kind === 'unreachable' ? 'critical' : 'warning') : 'resolved',
      message(server.name),
      `/teams/${server.team_id}/servers/${serverId}`,
    );
    await this.activity.record({
      teamId: server.team_id,
      kind:
        kind === 'unreachable'
          ? open
            ? 'server.unreachable'
            : 'server.recovered'
          : open
            ? 'alert.raised'
            : 'alert.resolved',
      message: message(server.name),
      link: `/teams/${server.team_id}/servers/${serverId}`,
      serverId,
    });
  }
}
