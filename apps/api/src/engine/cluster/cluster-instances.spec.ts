import type { DataSource } from 'typeorm';
import type { SecretBox } from '../../modules/secrets/secret-box.js';
import type { ClusterClient } from './cluster-client.js';
import { ClusterInstances } from './cluster-instances.js';

describe('a run in the cluster', () => {
  it("changes nothing when its variables name another instance than Zillsh's records do", async () => {
    let connected = 0;
    const recorded = (instanceId: string | null) =>
      new ClusterInstances(
        {
          query: () => Promise.resolve([{ instance_id: instanceId }]),
          manager: {
            findOneByOrFail: () => Promise.resolve({ id: instanceId }),
          },
        } as unknown as DataSource,
        {} as SecretBox,
        {
          connect: () => {
            connected++;
            throw new Error('nothing is reached here');
          },
        } as unknown as ClusterClient,
      );
    const run = (clusters: ClusterInstances) =>
      clusters.run(
        'run-1',
        'instance_remove',
        { zill_instance_id: 'bbbbbbbb' },
        () => undefined,
      );
    // Another instance's run, and a run of no instance at all.
    for (const instanceId of ['aaaaaaaa', null])
      await expect(run(recorded(instanceId))).rejects.toThrow(
        "Run run-1 isn't a run of this instance: nothing was changed",
      );
    expect(connected).toBe(0);
    // Its own run goes on, to Kubernetes.
    await expect(run(recorded('bbbbbbbb'))).rejects.toThrow(
      'nothing is reached here',
    );
    expect(connected).toBe(1);
  });
});
