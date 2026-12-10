import { createHmac } from 'node:crypto';
import { readWebhook, verifySignature } from './webhook.js';

const secret = 'webhook-secret';
const body = Buffer.from('{"ref":"refs/heads/main"}');
const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const sha = 'a'.repeat(40);

describe('verifySignature', () => {
  it("accepts GitHub's X-Hub-Signature-256 of the raw body", () => {
    expect(
      verifySignature({ 'x-hub-signature-256': signature }, body, secret),
    ).toBe(true);
    expect(
      verifySignature({ 'x-hub-signature-256': [signature] }, body, secret),
    ).toBe(true);
  });

  it('refuses a missing, wrong, short or misplaced signature', () => {
    expect(verifySignature({}, body, secret)).toBe(false);
    for (const wrong of [
      `sha256=${'0'.repeat(64)}`,
      signature.slice(0, -1),
      signature.replace('sha256=', ''),
      signature.toUpperCase(),
      '',
    ])
      expect(
        verifySignature({ 'x-hub-signature-256': wrong }, body, secret),
      ).toBe(false);
    expect(
      verifySignature(
        { 'x-hub-signature-256': signature },
        Buffer.from('{}'),
        secret,
      ),
    ).toBe(false);
    expect(
      verifySignature({ 'x-hub-signature-256': signature }, body, 'other'),
    ).toBe(false);
    // Other providers' headers are not GitHub's signature.
    expect(verifySignature({ 'x-gitlab-token': secret }, body, secret)).toBe(
      false,
    );
  });
});

describe('readWebhook', () => {
  it('reads a ping', () => {
    expect(readWebhook({ 'x-github-event': 'ping' }, { zen: 'x' })).toEqual({
      kind: 'ping',
    });
  });

  it("reads a push's branch, commit and first message line", () => {
    expect(
      readWebhook(
        { 'x-github-event': 'push' },
        {
          ref: 'refs/heads/feature/x',
          after: sha,
          head_commit: { message: `Fix\n\nmore${'x'.repeat(600)}` },
        },
      ),
    ).toEqual({
      kind: 'push',
      branch: 'feature/x',
      commit: sha,
      message: 'Fix',
    });
    expect(
      readWebhook(
        { 'x-github-event': 'push' },
        { ref: 'refs/heads/main', after: sha, head_commit: null },
      ),
    ).toEqual({ kind: 'push', branch: 'main', commit: sha, message: null });
  });

  it('ignores deletions, tags, other events and junk', () => {
    const ignored = { kind: 'ignore' };
    const push = { 'x-github-event': 'push' };
    expect(
      readWebhook(push, { ref: 'refs/heads/old', after: '0'.repeat(40) }),
    ).toEqual(ignored);
    expect(
      readWebhook(push, { ref: 'refs/heads/old', after: sha, deleted: true }),
    ).toEqual(ignored);
    expect(readWebhook(push, { ref: 'refs/tags/v1', after: sha })).toEqual(
      ignored,
    );
    expect(
      readWebhook(push, { ref: 'refs/heads/x', after: 'not-a-sha' }),
    ).toEqual(ignored);
    expect(readWebhook(push, { ref: 'refs/heads/x', after: sha.toUpperCase() })).toEqual(
      ignored,
    );
    expect(readWebhook(push, null)).toEqual(ignored);
    expect(readWebhook({ 'x-github-event': 'issues' }, {})).toEqual(ignored);
    expect(readWebhook({}, { ref: 'refs/heads/main', after: sha })).toEqual(
      ignored,
    );
  });
});
