// The engine's job names and payloads: a contract (engine writes it, api reads
// it). The api enqueues these on the `engine` queue. Payloads carry ids, never
// secrets: processors load what they need from the database when they run.

/** Bootstrap a server with the server_bootstrap playbook. */
export const SERVER_BOOTSTRAP = 'server.bootstrap';

export interface ServerBootstrapJob {
  serverId: string;
  /** The queued Run that records this bootstrap. */
  runId: string;
}

/** Deploy a build as its branch's instance with the instance_deploy playbook. */
export const INSTANCE_DEPLOY = 'instance.deploy';

export interface InstanceDeployJob {
  buildId: string;
  /** The queued Run that records this deploy. */
  runId: string;
}

/** Remove an instance with the instance_remove playbook, then delete it and its branch. */
export const INSTANCE_REMOVE = 'instance.remove';

export interface InstanceRemoveJob {
  instanceId: string;
  runId: string;
}
