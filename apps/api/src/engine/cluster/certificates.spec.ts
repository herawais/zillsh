import {
  certificateOf,
  certificatesIn,
  pendingReasons,
  tlsSecretsOf,
} from './certificates.js';
import {
  type ClusterConnection,
  ClusterError,
  type ClusterObject,
} from './cluster-client.js';

/** A cluster whose lists give these objects, by kind; a kind left out is one it doesn't have. */
const cluster = (lists: Record<string, ClusterObject[]>) =>
  ({
    list: async (_group: string, kind: string) => {
      if (lists[kind]) return lists[kind];
      throw new ClusterError(`This cluster has no ${kind}`, 404, true);
    },
  }) as unknown as ClusterConnection;

describe('what cert-manager says of a certificate', () => {
  const ready = { type: 'Ready', status: 'True' };

  it('is ready, with its end', () => {
    expect(
      certificateOf({
        status: { conditions: [ready], notAfter: '2027-03-01T00:00:00Z' },
      }),
    ).toEqual({
      ready: true,
      expiresAt: new Date('2027-03-01T00:00:00Z'),
      failure: null,
    });
  });

  it('failed, on one line, and not while it tries again', () => {
    const failed = {
      lastFailureTime: '2026-12-23T10:00:00Z',
      conditions: [
        { type: 'Ready', status: 'False' },
        { type: 'Issuing', status: 'False', message: 'The order\n  failed' },
      ],
    };
    expect(certificateOf({ status: failed })).toEqual({
      ready: false,
      expiresAt: null,
      failure: 'The order failed',
    });
    const trying = {
      ...failed,
      conditions: [{ type: 'Issuing', status: 'True' }],
    };
    expect(certificateOf({ status: trying }).failure).toBeNull();
    expect(certificateOf({}).failure).toBeNull();
  });

  it('failed to renew: the certificate stays, with the reason', () => {
    expect(
      certificateOf({
        status: {
          lastFailureTime: '2026-12-23T10:00:00Z',
          notAfter: '2027-01-01T00:00:00Z',
          conditions: [
            ready,
            { type: 'Issuing', status: 'False', message: 'no' },
          ],
        },
      }),
    ).toMatchObject({ ready: true, failure: 'no' });
  });

  it('is nothing, without an error, in a cluster without cert-manager', async () => {
    expect(await certificatesIn(cluster({}), 'a=b')).toBeNull();
    expect((await pendingReasons(cluster({}))).size).toBe(0);
  });

  it('gives the reason of a pending proof, by domain', async () => {
    const reasons = await pendingReasons(
      cluster({
        Challenge: [
          { spec: { dnsName: 'a.test' }, status: { reason: 'no such\nhost' } },
          { spec: { dnsName: 'b.test' }, status: {} },
          {},
        ],
      }),
    );
    expect([...reasons]).toEqual([['a.test', 'no such host']]);
  });
});

it('takes only the instance’s own certificate Secrets for its own', async () => {
  const hash = '0123456789abcdef';
  const names = [
    `zill-k3x9m2pa-tls-${hash}`,
    // The key of a certificate being made, another instance's, and others.
    `zill-k3x9m2pa-tls-${hash}-x7k2p`,
    `zill-k3x9m2pb-tls-${hash}`,
    'zill-k3x9m2pa-password',
    'zillsh-tls',
  ];
  expect(
    await tlsSecretsOf(
      cluster({ Secret: names.map((name) => ({ metadata: { name } })) }),
      'k3x9m2pa',
    ),
  ).toEqual([names[0]]);
});
