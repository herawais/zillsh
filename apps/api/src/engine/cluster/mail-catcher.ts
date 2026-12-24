import type { ExecResult } from '../ssh/ssh-exec.js';
import { type ClusterClient, ClusterError } from './cluster-client.js';

/**
 * The cluster's mail catcher, one Mailpit for all instances: the chart's
 * names (mailpit.yaml; cluster-layout.md, "The mail catcher").
 */
export const CATCHER = {
  /** Its Service and Deployment. */
  name: 'zillsh-mailpit',
  /** SMTP. */
  port: 1025,
  labels: {
    'app.kubernetes.io/name': 'zillsh',
    'app.kubernetes.io/component': 'mailpit',
  },
};
const LABELS = Object.entries(CATCHER.labels)
  .map((label) => label.join('='))
  .join(',');

/**
 * Reads caught mail in the cluster, with a command in Mailpit's pod: nothing
 * reaches its API over the network. A contract, as SshExec is for a server.
 * Every instance's messages are there: the caller checks whose each one is.
 */
export class MailCatcher {
  constructor(private readonly client: ClusterClient) {}

  /**
   * What Mailpit's API answers at this URL: JSON, or null for its 404. The
   * caller has checked what is in the URL. Throws a ClusterError.
   */
  async get(url: string): Promise<string | null> {
    const cluster = this.client.connect();
    const pod = (await cluster.pods(LABELS)).find(
      ({ metadata, status }) =>
        !metadata?.deletionTimestamp &&
        status?.phase === 'Running' &&
        status.containerStatuses?.every(({ ready }) => ready),
    );
    if (!pod)
      throw new ClusterError(
        "The cluster's mail catcher isn't running. Zillsh's Helm chart starts it: upgrade it if it is older than Zillsh",
      );
    const result: ExecResult = await cluster.run(
      pod.metadata!.name!,
      'mailpit',
      ['wget', '-qO-', '-T', '10', url],
    );
    if (result.exitCode === 0) return result.stdout;
    // BusyBox's wget ends every failure with 1.
    if (/HTTP\/1\.\d 404/.test(result.stderr)) return null;
    throw new ClusterError("The cluster's mail catcher did not answer");
  }
}
