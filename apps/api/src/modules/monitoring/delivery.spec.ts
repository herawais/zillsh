import { createHmac } from 'node:crypto';
import {
  type Message,
  severityWord,
  signature,
  slackBody,
  slackEscape,
  webhookBody,
} from './delivery.js';

const message = (over: Partial<Message> = {}): Message => ({
  kind: 'update_failed',
  severity: 'warning',
  text: 'Update of shop failed',
  link: '/teams/t1/instances/abcd1234/updates/u1',
  createdAt: new Date('2026-12-11T10:00:00Z'),
  ...over,
});
const url = 'https://zill.example.com/teams/t1/instances/abcd1234/updates/u1';

describe('message bodies', () => {
  it('escapes &, < and > as Slack requires, and nothing else', () => {
    expect(slackEscape('R&D <prod> *box* _1_')).toBe(
      'R&amp;D &lt;prod&gt; *box* _1_',
    );
  });

  it("writes Slack's format: a fallback text and a block, with the severity as a word and a link to Zillsh", () => {
    const body = slackBody(
      message({
        text: 'Server <R&D> does not answer',
        kind: 'server_unreachable',
        severity: 'critical',
      }),
      'https://zill.example.com/teams/t1/servers/s1?a=1&b=2',
    );
    expect(body).toEqual({
      text: '*Critical*: Server &lt;R&amp;D&gt; does not answer <https://zill.example.com/teams/t1/servers/s1?a=1&amp;b=2|Open in Zillsh>',
      blocks: [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: '*Critical*: Server &lt;R&amp;D&gt; does not answer\n<https://zill.example.com/teams/t1/servers/s1?a=1&amp;b=2|Open in Zillsh>',
          },
        },
      ],
    });
    // The URL decides the channel and the name.
    expect(Object.keys(body).sort()).toEqual(['blocks', 'text']);
    expect(slackBody(message(), null).text).toBe(
      '*Failed*: Update of shop failed',
    );
  });

  it('names the severity in a word', () => {
    expect(severityWord(message())).toBe('Failed');
    expect(
      severityWord(message({ kind: 'backup_succeeded', severity: 'info' })),
    ).toBe('Succeeded');
    expect(
      severityWord(message({ kind: 'server_ready', severity: 'info' })),
    ).toBe('Ready');
    expect(
      severityWord(message({ kind: 'disk_resolved', severity: 'resolved' })),
    ).toBe('Recovered');
    expect(
      severityWord(message({ kind: 'disk_high', severity: 'warning' })),
    ).toBe('Warning');
    expect(severityWord(message({ kind: 'test', severity: 'info' }))).toBe(
      'Test',
    );
  });

  it("keeps the webhook's JSON as it was, plus the absolute url, signed as before", () => {
    const body = JSON.stringify(webhookBody(message(), url));
    expect(JSON.parse(body)).toEqual({
      text: 'Update of shop failed',
      kind: 'update_failed',
      severity: 'warning',
      link: '/teams/t1/instances/abcd1234/updates/u1',
      createdAt: '2026-12-11T10:00:00.000Z',
      url,
    });
    expect(signature('s3cret', body)).toBe(
      `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`,
    );
  });
});
