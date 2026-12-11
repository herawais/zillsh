// Raises notifications. The engine calls this when runs fail or succeed,
// servers stop or start answering, and after each metrics collection (a
// contract: api writes it, engine reads it).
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
import { instanceLink, updateLink } from '../instances/views.js';
import {
  type AlertKind,
  Destination,
  Notification,
  type Severity,
} from './entities.js';
import { inBell, matches } from './events.js';

/** Fraction of disk or memory above which a server is in trouble. */
const HIGH = 0.9;
/** Consecutive readings above HIGH before an alert opens. */
const READINGS = 3;

/** What an open alert says: in its notification, its activity and the team overview. */
export const openAlertMessage = (kind: AlertKind, server: string) =>
  kind === 'unreachable'
    ? `Server ${server} does not answer`
    : `Server ${server} is using over 90 % of its ${kind}`;

/** A failed run's kind, by its playbook. */
const FAILED: Record<string, string> = {
  server_bootstrap: 'bootstrap_failed',
  instance_deploy: 'update_failed',
  instance_remove: 'removal_failed',
  instance_backup: 'backup_failed',
  instance_restore: 'restore_failed',
};

/**
 * A job that succeeded, raised by the job itself once it has recorded its
 * success. Each names what it is about: a restore's run has no link to its
 * instance.
 */
export type JobSuccess =
  | { kind: 'update_succeeded'; instanceId: string; updateId: string }
  | { kind: 'backup_succeeded'; instanceId: string; backupId: string }
  | { kind: 'restore_succeeded'; instanceId: string; backupId: string }
  | { kind: 'server_ready'; serverId: string };

const sizeOf = (bytes: number) => {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${unit ? value.toFixed(1) : value} ${units[unit]}`;
};

interface Raised {
  teamId: string;
  message: string;
  link: string;
  instanceId: string | null;
}

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly activity: ActivityService,
  ) {}

  /**
   * A run ended failed: an update, a bootstrap, a removal, a backup, a restore.
   * `instance` is the instance no row links to its run: a removal passes its
   * name, a restore the instance itself.
   */
  async runFailed(
    runId: string,
    instance?: string | { id: string; name: string },
  ): Promise<void> {
    const [row] = (await this.dataSource.query(
      `SELECT r.playbook, s.id AS server_id, s.name AS server, s.team_id,
              u.id AS update_id, coalesce(i.id, bi.id) AS instance_id,
              coalesce(i.name, bi.name, b.source_name) AS instance, b.kind AS backup_kind
       FROM runs r JOIN servers s ON s.id = r.server_id
       LEFT JOIN updates u ON u.run_id = r.id
       LEFT JOIN instances i ON i.id = u.instance_id
       LEFT JOIN backups b ON b.run_id = r.id
       LEFT JOIN instances bi ON bi.id = b.instance_id
       WHERE r.id = $1`,
      [runId],
    )) as {
      playbook: string;
      server_id: string;
      server: string;
      team_id: string;
      update_id: string | null;
      instance_id: string | null;
      instance: string | null;
      backup_kind: string | null;
    }[];
    if (!row) return;
    let instanceId = typeof instance === 'object' ? instance.id : null;
    if (typeof instance === 'string') {
      // A removal that failed leaves its instance in place; names are unique in a team.
      const [found] = (await this.dataSource.query(
        'SELECT id FROM instances WHERE team_id = $1 AND name = $2',
        [row.team_id, instance],
      )) as { id: string }[];
      instanceId = found?.id ?? null;
    }
    instanceId ??= row.instance_id;
    const name =
      (typeof instance === 'object' ? instance.name : instance) ?? row.instance;
    const what: Record<string, string> = {
      server_bootstrap: `Bootstrap of server ${row.server} failed`,
      instance_deploy: `Update of ${name ?? 'an instance'} failed`,
      instance_remove: `Removal of ${name ?? 'an instance'} failed`,
      instance_backup: name
        ? `${row.backup_kind === 'scheduled' ? 'Scheduled backup' : 'Backup'} of ${name} failed`
        : `Backup on server ${row.server} failed`,
      instance_restore: name
        ? `Restore into ${name} failed`
        : `Restore on server ${row.server} failed`,
    };
    const onInstance = (path: string) =>
      instanceId ? `${instanceLink(row.team_id, instanceId)}${path}` : null;
    const link =
      (row.update_id && row.instance_id
        ? updateLink(row.team_id, row.instance_id, row.update_id)
        : null) ??
      (row.playbook === 'instance_backup' || row.playbook === 'instance_restore'
        ? onInstance('/backups')
        : row.playbook === 'instance_remove'
          ? onInstance('')
          : null) ??
      `/teams/${row.team_id}/servers/${row.server_id}`;
    await this.notify(
      row.team_id,
      FAILED[row.playbook] ?? 'run_failed',
      'warning',
      what[row.playbook] ?? `A run on ${row.server} failed`,
      link,
      instanceId,
    );
  }

  /**
   * A job succeeded. Reaches destinations, never the bell. Never throws: an
   * alert must never fail the job that raised it.
   */
  async succeeded(event: JobSuccess): Promise<void> {
    try {
      const raised = await this.describe(event);
      if (raised)
        await this.notify(
          raised.teamId,
          event.kind,
          'info',
          raised.message,
          raised.link,
          raised.instanceId,
        );
    } catch (error) {
      this.logger.error(
        `Could not raise ${event.kind}: ${(error as Error).message}`,
      );
    }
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

  /**
   * Records a notification and queues one delivery for each destination that
   * takes it. `instanceId` names the instance it is about, for destinations
   * that take only Production instances. A queue error is logged, not thrown.
   */
  async notify(
    teamId: string,
    kind: string,
    severity: Severity,
    message: string,
    link: string | null,
    instanceId: string | null = null,
  ) {
    const notification = await this.dataSource.manager.save(
      this.dataSource.manager.create(Notification, {
        teamId,
        kind,
        severity,
        message: message.slice(0, 500),
        link,
        instanceId,
      }),
    );
    // The bell refetches on this; a success never shows there.
    if (inBell(kind))
      await this.activity.changed(teamId, {
        kind: 'notification',
        id: notification.id,
      });
    await this.queueDeliveries(notification).catch((error: unknown) =>
      this.logger.warn(
        `Could not queue the deliveries of notification ${notification.id}: ${String(error)}`,
      ),
    );
    return notification;
  }

  private async queueDeliveries(notification: Notification) {
    const destinations = await this.dataSource.manager.find(Destination, {
      where: { teamId: notification.teamId },
      select: { id: true, events: true, productionOnly: true },
    });
    if (!destinations.length) return;
    // Production as it is when the event is raised.
    const [instance] = notification.instanceId
      ? ((await this.dataSource.query(
          'SELECT production FROM instances WHERE id = $1',
          [notification.instanceId],
        )) as { production: boolean }[])
      : [];
    const production = instance?.production === true;
    const jobs = destinations
      .filter((d) => matches(d, notification.kind, production))
      .map((d) => {
        const data: NotificationDeliverJob = {
          notificationId: notification.id,
          destinationId: d.id,
        };
        return {
          name: NOTIFICATION_DELIVER,
          data,
          opts: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5_000 },
            removeOnComplete: 1000,
            removeOnFail: 1000,
          },
        };
      });
    if (jobs.length) await this.queue.addBulk(jobs);
  }

  /** What a success says, from what its job just recorded. */
  private async describe(event: JobSuccess): Promise<Raised | null> {
    const one = async <T>(sql: string, params: unknown[]) =>
      ((await this.dataSource.query(sql, params)) as T[])[0] as T | undefined;
    switch (event.kind) {
      case 'update_succeeded': {
        const row = await one<{
          team_id: string;
          name: string;
          trigger: string;
        }>(
          `SELECT i.team_id, i.name, u.trigger FROM updates u
           JOIN instances i ON i.id = u.instance_id WHERE u.id = $1 AND i.id = $2`,
          [event.updateId, event.instanceId],
        );
        return row
          ? {
              teamId: row.team_id,
              message: `Update of ${row.name} succeeded (${row.trigger})`,
              link: updateLink(row.team_id, event.instanceId, event.updateId),
              instanceId: event.instanceId,
            }
          : null;
      }
      case 'backup_succeeded': {
        const row = await one<{
          team_id: string;
          name: string;
          kind: string;
          bytes: string | null;
        }>(
          `SELECT i.team_id, i.name, b.kind, b.database_bytes + b.filestore_bytes AS bytes
           FROM backups b JOIN instances i ON i.id = b.instance_id
           WHERE b.id = $1 AND i.id = $2`,
          [event.backupId, event.instanceId],
        );
        const size = row?.bytes ? ` (${sizeOf(Number(row.bytes))})` : '';
        return row
          ? {
              teamId: row.team_id,
              message: `${row.kind === 'scheduled' ? 'Scheduled backup' : 'Backup'} of ${row.name} succeeded${size}`,
              link: `${instanceLink(row.team_id, event.instanceId)}/backups`,
              instanceId: event.instanceId,
            }
          : null;
      }
      case 'restore_succeeded': {
        const row = await one<{ team_id: string; name: string }>(
          'SELECT team_id, name FROM instances WHERE id = $1',
          [event.instanceId],
        );
        return row
          ? {
              teamId: row.team_id,
              message: `Restore into ${row.name} succeeded`,
              link: `${instanceLink(row.team_id, event.instanceId)}/backups`,
              instanceId: event.instanceId,
            }
          : null;
      }
      case 'server_ready': {
        const row = await one<{ team_id: string; name: string }>(
          'SELECT team_id, name FROM servers WHERE id = $1',
          [event.serverId],
        );
        return row
          ? {
              teamId: row.team_id,
              message: `Server ${row.name} is ready`,
              link: `/teams/${row.team_id}/servers/${event.serverId}`,
              instanceId: null,
            }
          : null;
      }
    }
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
