import { createHmac } from 'node:crypto';
import { readWebhook, verifyWebhook } from './webhook.js';

const secret = 'webhook-secret';
const body = Buffer.from('{"ref":"refs/heads/main"}');
const hmac = createHmac('sha256', secret).update(body).digest('hex');
const sha = 'a'.repeat(40);

describe('verifyWebhook', () => {
  it("accepts each provider's signature", () => {
    expect(
      verifyWebhook({ 'x-hub-signature-256': `sha256=${hmac}` }, body, secret),
    ).toBe(true);
    expect(verifyWebhook({ 'x-gitea-signature': hmac }, body, secret)).toBe(
      true,
    );
    expect(verifyWebhook({ 'x-gitlab-token': secret }, body, secret)).toBe(
      true,
    );
  });

  it('refuses a missing, wrong or misplaced signature', () => {
    expect(verifyWebhook({}, body, secret)).toBe(false);
    expect(
      verifyWebhook(
        { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` },
        body,
        secret,
      ),
    ).toBe(false);
    expect(
      verifyWebhook(
        { 'x-hub-signature-256': `sha256=${hmac}` },
        Buffer.from('{}'),
        secret,
      ),
    ).toBe(false);
    expect(verifyWebhook({ 'x-gitlab-token': 'guess' }, body, secret)).toBe(
      false,
    );
    expect(verifyWebhook({ 'x-gitea-signature': 'short' }, body, secret)).toBe(
      false,
    );
  });
});

describe('readWebhook', () => {
  it('reads pushes from each provider', () => {
    expect(
      readWebhook(
        { 'x-github-event': 'push' },
        {
          ref: 'refs/heads/main',
          after: sha,
          head_commit: { message: 'Fix\n\nmore' },
        },
      ),
    ).toEqual({ kind: 'push', branch: 'main', commit: sha, message: 'Fix' });
    expect(
      readWebhook(
        { 'x-gitlab-event': 'Push Hook' },
        {
          ref: 'refs/heads/dev',
          after: sha,
          commits: [{ id: sha, message: 'Add' }],
        },
      ),
    ).toEqual({ kind: 'push', branch: 'dev', commit: sha, message: 'Add' });
  });

  it('recognises deleted branches, and ignores tags, pings and junk', () => {
    expect(
      readWebhook(
        { 'x-gitea-event': 'push' },
        { ref: 'refs/heads/old', after: '0'.repeat(40) },
      ),
    ).toEqual({
      kind: 'delete',
      branch: 'old',
    });
    expect(
      readWebhook(
        { 'x-github-event': 'push' },
        { ref: 'refs/tags/v1', after: sha },
      ),
    ).toEqual({ kind: 'ignore' });
    expect(readWebhook({ 'x-github-event': 'ping' }, {})).toEqual({
      kind: 'ignore',
    });
    expect(
      readWebhook(
        { 'x-github-event': 'push' },
        { ref: 'refs/heads/x', after: 'not-a-sha' },
      ),
    ).toEqual({
      kind: 'ignore',
    });
    expect(readWebhook({ 'x-github-event': 'push' }, null)).toEqual({
      kind: 'ignore',
    });
  });
});
