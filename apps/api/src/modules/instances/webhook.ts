// Verifies and reads GitHub's push webhooks (Gitea sends the same headers).
// Everything here runs before Zillsh trusts the request, so it compares in
// constant time and never throws on odd input.
import { createHmac, timingSafeEqual } from 'node:crypto';

type Headers = Record<string, string | string[] | undefined>;

const header = (headers: Headers, name: string) => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/** True when X-Hub-Signature-256 is the HMAC of the raw body with the secret. */
export function verifySignature(
  headers: Headers,
  rawBody: Buffer,
  secret: string,
): boolean {
  const signature = header(headers, 'x-hub-signature-256');
  if (!signature) return false;
  const expected = Buffer.from(
    `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`,
  );
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type WebhookEvent =
  | { kind: 'ping' }
  | { kind: 'push'; branch: string; commit: string; message: string | null }
  | { kind: 'ignore' };

const ZERO = /^0+$/;

/** Reads a verified webhook: a ping, a push of a commit to a branch, or anything else. */
export function readWebhook(headers: Headers, body: unknown): WebhookEvent {
  const event = header(headers, 'x-github-event');
  if (event === 'ping') return { kind: 'ping' };
  if (event !== 'push') return { kind: 'ignore' };

  const payload = (body ?? {}) as {
    ref?: unknown;
    after?: unknown;
    deleted?: unknown;
    head_commit?: { message?: unknown } | null;
  };
  if (typeof payload.ref !== 'string' || !payload.ref.startsWith('refs/heads/'))
    return { kind: 'ignore' };
  const after = typeof payload.after === 'string' ? payload.after : '';
  // A deleted branch, or a commit id instance_deploy would not take.
  if (
    payload.deleted === true ||
    ZERO.test(after) ||
    !/^[0-9a-f]{40}$/.test(after)
  )
    return { kind: 'ignore' };
  const raw = payload.head_commit?.message;
  return {
    kind: 'push',
    branch: payload.ref.slice('refs/heads/'.length),
    commit: after,
    message: typeof raw === 'string' ? raw.split('\n')[0].slice(0, 500) : null,
  };
}
