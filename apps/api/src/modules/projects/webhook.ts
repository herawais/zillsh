// Verifies and reads push webhooks from GitHub, Gitea and GitLab. Everything
// here runs before Zillsh trusts the request, so it compares in constant time
// and never throws on odd input.
import { createHmac, timingSafeEqual } from 'node:crypto';

type Headers = Record<string, string | string[] | undefined>;

const header = (headers: Headers, name: string) => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** True when one provider's signature over the raw body matches the secret. */
export function verifyWebhook(
  headers: Headers,
  rawBody: Buffer,
  secret: string,
): boolean {
  const hmac = createHmac('sha256', secret).update(rawBody).digest('hex');
  const github = header(headers, 'x-hub-signature-256');
  if (github) return same(github, `sha256=${hmac}`);
  const gitea = header(headers, 'x-gitea-signature');
  if (gitea) return same(gitea, hmac);
  const gitlab = header(headers, 'x-gitlab-token');
  if (gitlab) return same(gitlab, secret);
  return false;
}

export type WebhookEvent =
  | { kind: 'push'; branch: string; commit: string; message: string | null }
  | { kind: 'delete'; branch: string }
  | { kind: 'ignore' };

const ZERO = /^0+$/;

/** Reads a verified webhook's event: a push to a branch, a deleted branch, or anything else. */
export function readWebhook(headers: Headers, body: unknown): WebhookEvent {
  const event =
    header(headers, 'x-github-event') ??
    header(headers, 'x-gitea-event') ??
    header(headers, 'x-gitlab-event');
  if (event !== 'push' && event !== 'Push Hook') return { kind: 'ignore' };

  const payload = (body ?? {}) as {
    ref?: unknown;
    after?: unknown;
    deleted?: unknown;
    head_commit?: { message?: unknown } | null;
    commits?: { id?: unknown; message?: unknown }[];
  };
  if (typeof payload.ref !== 'string' || !payload.ref.startsWith('refs/heads/'))
    return { kind: 'ignore' };
  const branch = payload.ref.slice('refs/heads/'.length);
  const after = typeof payload.after === 'string' ? payload.after : '';
  if (payload.deleted === true || ZERO.test(after))
    return { kind: 'delete', branch };
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(after)) return { kind: 'ignore' };

  const last = payload.commits?.at(-1);
  const raw =
    payload.head_commit?.message ??
    (last?.id === after ? last?.message : undefined);
  const message =
    typeof raw === 'string' ? raw.split('\n')[0].slice(0, 500) : null;
  return { kind: 'push', branch, commit: after, message };
}
