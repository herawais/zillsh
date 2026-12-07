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
