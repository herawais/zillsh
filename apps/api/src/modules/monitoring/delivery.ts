// Sends a notification to the team's webhook. The URL is chosen by a team
// owner and fetched from the control plane, so in production it must be
// HTTPS and must not resolve to a private, loopback or link-local address.
import { Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { DataSource } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Team } from '../teams/entities.js';
import { Notification } from './entities.js';

const PRIVATE = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^::1$/,
  /^f[cd][0-9a-f]{2}:/i,
  /^fe80:/i,
  /^::ffff:(127|10|192\.168|169\.254)\./i,
  /^::$/,
];
export const isPrivateAddress = (ip: string) => PRIVATE.some((p) => p.test(ip));

/** Refuses a webhook target the control plane must not reach. */
export async function checkWebhookTarget(
  url: string,
  production: boolean,
): Promise<void> {
  const parsed = new URL(url);
  if (production && parsed.protocol !== 'https:')
    throw new Error('Webhook URLs must use HTTPS');
  if (!production) return; // development: any address, for local test receivers
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host)
    ? [host]
    : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.some(isPrivateAddress))
    throw new Error('Webhook URLs must not point at private addresses');
}

export const signature = (secret: string, body: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

@Injectable()
export class NotificationDelivery {
  private readonly production = loadConfig().secureCookies;

  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
  ) {}

  /** Throws when delivery fails, so the job is retried. */
  async deliver(notificationId: string): Promise<void> {
    const notification = await this.dataSource.manager.findOneBy(Notification, {
      id: notificationId,
    });
    const team =
      notification &&
      (await this.dataSource.manager.findOneBy(Team, {
        id: notification.teamId,
      }));
    if (!notification || !team?.webhookUrl || !team.webhookSecret) return; // removed meanwhile
    await checkWebhookTarget(team.webhookUrl, this.production);
    const body = JSON.stringify({
      text: notification.message,
      kind: notification.kind,
      severity: notification.severity,
      link: notification.link,
      createdAt: notification.createdAt,
    });
    const res = await fetch(team.webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Zill',
        'X-Zill-Signature': signature(
          this.secrets.decrypt(team.webhookSecret),
          body,
        ),
      },
      body,
      redirect: 'error', // a redirect could lead anywhere
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`The webhook answered ${res.status}`);
  }
}
