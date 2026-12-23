import { ApiException } from '@kubernetes/client-node';
import { cloudnativepgProblem, keepaliveProblem } from './checks.js';
import { ClusterClient, clusterError } from './cluster-client.js';

// The checks themselves run on a real cluster, in ../processors/cluster-check.spec.ts.
describe('what the checks decide', () => {
  it('wants CloudNativePG 1.30, or 1.31 from Kubernetes 1.37', () => {
    expect(cloudnativepgProblem('1.30.0', 'v1.36.2')).toBeNull();
    expect(cloudnativepgProblem('1.31.0', 'v1.37.4+k3s1')).toBeNull();
    expect(cloudnativepgProblem('2.0.0', 'v1.40.0')).toBeNull();
    expect(cloudnativepgProblem('1.29.3', 'v1.36.2')).toBe(
      'CloudNativePG is 1.29.3, and Zillsh needs 1.30 or later',
    );
    expect(cloudnativepgProblem('1.30.0', 'v1.37.4+k3s1')).toBe(
      'CloudNativePG is 1.30.0, and Kubernetes 1.37 needs 1.31 or later',
    );
  });

  it('wants keepalives that notice a dead node within two minutes', () => {
    const keepalives = (idle: string, interval: string, count: string) => ({
      tcp_keepalives_idle: idle,
      tcp_keepalives_interval: interval,
      tcp_keepalives_count: count,
    });
    expect(keepaliveProblem(keepalives('15', '5', '3'))).toBeNull();
    expect(keepaliveProblem(keepalives('1min', '10s', '3'))).toBeNull();
    expect(keepaliveProblem({})).toMatch(/^lacks its TCP keepalives/);
    // 0 is the system's own: two hours.
    expect(keepaliveProblem(keepalives('0', '5', '3'))).toMatch(/^lacks/);
    expect(keepaliveProblem(keepalives('600', '5', '3'))).toMatch(
      /^notices a dead node only after 615 seconds/,
    );
  });
});

describe('clusterError', () => {
  it("keeps Kubernetes's message, and never the body or the headers", () => {
    const body = {
      kind: 'Status',
      message: 'jobs.batch is forbidden',
      details: { secret: 'the-secret' },
    };
    for (const sent of [body, JSON.stringify(body)]) {
      const error = clusterError(
        new ApiException(403, 'Unsuccessful', sent, { 'set-cookie': 'c00kie' }),
      );
      expect(error).toMatchObject({
        message: 'jobs.batch is forbidden',
        code: 403,
      });
    }
    expect(
      clusterError(new ApiException(502, 'x', '<html>the-secret', {})).message,
    ).toBe('Kubernetes answered 502');
    expect(
      clusterError(
        new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') }),
      ).message,
    ).toBe("Kubernetes can't be reached: ECONNREFUSED");
    // What AbortSignal.timeout throws: no answer, so what waits asks again.
    expect(
      clusterError(new DOMException('aborted', 'TimeoutError')),
    ).toMatchObject({
      message: 'Kubernetes did not answer within 30 seconds',
      code: null,
    });
  });

  it('says when nothing is set up, or KUBECONFIG has no file yet', () => {
    expect(() => new ClusterClient(undefined).connect()).toThrow(
      "Zillsh isn't set up to run Odoo in a cluster",
    );
    expect(() =>
      new ClusterClient({
        namespace: 'n',
        postgres: 'p',
        storageClass: 's',
        runtimeImage: 'i',
        ingressAnnotations: {},
        kubeconfig: '/nowhere/config',
      }).connect(),
    ).toThrow(
      "Kubernetes can't be reached: there is no file /nowhere/config (KUBECONFIG)",
    );
  });
});
