import type { V1Pod } from '@kubernetes/client-node';
import type { ClusterClient } from './cluster-client.js';
import { MailCatcher } from './mail-catcher.js';

const pod = (name: string, more: object = {}, ready = true): V1Pod => ({
  metadata: { name },
  status: {
    phase: 'Running',
    containerStatuses: [{ name: 'mailpit', ready }] as never,
    ...more,
  },
});

describe('MailCatcher', () => {
  const run = vi.fn();
  const pods = vi.fn();
  const catcher = new MailCatcher({
    connect: () => ({ pods, run }),
  } as unknown as ClusterClient);
  const url = 'http://127.0.0.1:8025/api/v1/message/abcdefgh1';

  it('asks the pod that runs, not one evicted or not ready', async () => {
    pods.mockResolvedValue([
      pod('evicted', { phase: 'Failed' }),
      pod('starting', {}, false),
      pod('works'),
    ]);
    run.mockResolvedValue({ exitCode: 0, stdout: '{}', stderr: '' });
    expect(await catcher.get(url)).toBe('{}');
    expect(pods).toHaveBeenCalledWith(
      'app.kubernetes.io/name=zillsh,app.kubernetes.io/component=mailpit',
    );
    expect(run.mock.calls).toEqual([
      ['works', 'mailpit', ['wget', '-qO-', '-T', '10', url]],
    ]);
  });

  it('tells a missing message from a catcher that fails', async () => {
    run.mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: 'wget: server returned error: HTTP/1.1 404 Not Found',
    });
    expect(await catcher.get(url)).toBeNull();
    run.mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: "wget: can't connect to remote host: Connection refused",
    });
    await expect(catcher.get(url)).rejects.toThrow('did not answer');
    pods.mockResolvedValue([]);
    await expect(catcher.get(url)).rejects.toThrow("isn't running");
  });
});
