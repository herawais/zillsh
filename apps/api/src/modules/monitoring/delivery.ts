// Sends notifications to a team's destinations: one queued job per
// notification and destination (NOTIFICATION_DELIVER), or one test message
// sent right away. Where a URL may point is in targets.ts.
import { Injectable, Logger } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { DataSource } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import type { NotificationDeliverJob } from '../../engine/jobs.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Team } from '../teams/entities.js';
import { Destination, Notification, type Severity } from './entities.js';
import { DeliveryError, post, resolveTarget } from './targets.js';

export const signature = (secret: string, body: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

/** What a message says: a notification, or a test. */
export interface Message {
  kind: string;
  severity: Severity;
  text: string;
  /** A dashboard path. */
  link: string | null;
  createdAt: Date;
}

/** Slack wants these three escaped in text, and nothing else. */
export const slackEscape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The severity as a word, for a person reading the channel. */
export function severityWord({
  kind,
  severity,
}: Pick<Message, 'kind' | 'severity'>): string {
  if (kind === 'test') return 'Test';
  if (kind.endsWith('_failed')) return 'Failed';
  if (kind.endsWith('_succeeded')) return 'Succeeded';
  if (kind === 'server_ready') return 'Ready';
  return {
    resolved: 'Recovered',
    critical: 'Critical',
    warning: 'Warning',
    info: 'Info',
  }[severity];
}

/** Slack's incoming-webhook format: a fallback text, and a block with an "Open in Zillsh" link. No channel or username: the URL decides them. */
export function slackBody(message: Message, url: string | null) {
  const line = `*${severityWord(message)}*: ${slackEscape(message.text)}`;
  const link = url ? `<${slackEscape(url)}|Open in Zillsh>` : null;
  return {
    text: link ? `${line} ${link}` : line,
    blocks: [
      {
        type: 'section',
        text: { type: 'mrkdwn', text: link ? `${line}\n${link}` : line },
      },
    ],
  };
}

/** Zillsh's own JSON, signed: as before M14, plus the absolute `url`. */
export const webhookBody = (message: Message, url: string | null) => ({
  text: message.text,
  kind: message.kind,
  severity: message.severity,
  link: message.link,
  createdAt: message.createdAt,
  url,
});

@Injectable()
export class NotificationDelivery {
  private readonly logger = new Logger(NotificationDelivery.name);
  private readonly config = loadConfig();

  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
  ) {}

  /**
   * One queued delivery. Throws when it fails, so the job is retried; after
   * the `final` attempt, the destination records the failure.
   */
  async deliver(
    { notificationId, destinationId }: NotificationDeliverJob,
    final = true,
  ): Promise<void> {
    // A job queued before M14 has no destination: there is nothing to send it to.
    if (!notificationId || !destinationId) return;
    const notification = await this.dataSource.manager.findOneBy(Notification, {
      id: notificationId,
    });
    const destination =
      notification &&
      (await this.dataSource.manager.findOneBy(Destination, {
        id: destinationId,
        teamId: notification.teamId,
      }));
    if (!notification || !destination) return; // deleted meanwhile
    const error = await this.send(destination, {
      kind: notification.kind,
      severity: notification.severity,
      text: notification.message,
      link: notification.link,
      createdAt: notification.createdAt,
    });
    if (!error || final) await this.record(destination.id, error);
    if (error) throw new DeliveryError(error);
  }

  /** "Send test": one attempt, now. Records the result like a delivery. */
  async test(
    destination: Destination,
  ): Promise<{ ok: boolean; error: string | null }> {
    const team = await this.dataSource.manager.findOneByOrFail(Team, {
      id: destination.teamId,
    });
    const error = await this.send(destination, {
      kind: 'test',
      severity: 'info',
      text: `Test message from Zillsh for the team ${team.name}`,
      link: `/teams/${team.id}/settings/notifications`,
      createdAt: new Date(),
    });
    await this.record(destination.id, error);
    return { ok: !error, error };
  }

  /** Sends once. Resolves with why it failed, in safe words, or null. */
  private async send(
    destination: Destination,
    message: Message,
  ): Promise<string | null> {
    try {
      const target = await resolveTarget(
        this.secrets.decrypt(destination.url), // in memory only
        this.config.production,
      );
      const url = message.link
        ? `${this.config.publicUrl}${message.link}`
        : null;
      const body = JSON.stringify(
        destination.type === 'slack'
          ? slackBody(message, url)
          : webhookBody(message, url),
      );
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'Zillsh',
      };
      if (destination.type === 'webhook' && destination.secret)
        headers['X-Zill-Signature'] = signature(
          this.secrets.decrypt(destination.secret),
          body,
        );
      const status = await post(target, headers, body);
      return status >= 200 && status < 300 ? null : `Answered ${status}`;
    } catch (error) {
      if (error instanceof DeliveryError) return error.message;
      // Anything else is ours, not the receiver's. Its message is never
      // stored or logged: it could hold the URL.
      this.logger.error(
        `Delivery to destination ${destination.id} failed: ${(error as Error).name}`,
      );
      return 'Could not send';
    }
  }

  private async record(destinationId: string, error: string | null) {
    await this.dataSource.manager.update(
      Destination,
      destinationId,
      error
        ? { lastFailureAt: new Date(), lastError: error.slice(0, 200) }
        : { lastSuccessAt: new Date() },
    );
  }
}
