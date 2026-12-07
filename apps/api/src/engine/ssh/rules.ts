// What a host, port, SSH user or host key may look like before it reaches
// ssh, ssh-keyscan or Ansible. Ansible evaluates {{ … }} in inventory values,
// and a value starting with "-" would be read as an option, so anything that
// came from a user must pass these first. The api uses the same rules to
// validate input (a contract: engine writes it, api reads it).

/** A host name or IP address. No spaces, quotes or braces, and no leading "-". */
export const HOST = /^[A-Za-z0-9:][A-Za-z0-9.:-]*$/;
/** A Linux user name. */
export const SSH_USER = /^[a-z_][a-z0-9_-]*$/;
/** One public key: type, base64 blob, optional comment, on one line. */
export const HOST_KEY =
  /^[a-z0-9][a-z0-9@.-]* [A-Za-z0-9+/]+={0,3}( [^\r\n]*)?$/;

export const isPort = (port: number) =>
  Number.isInteger(port) && port >= 1 && port <= 65535;

export function assertHost(host: string): void {
  if (!HOST.test(host)) throw new Error('Invalid host');
}

export function assertPort(port: number): void {
  if (!isPort(port)) throw new Error('Invalid SSH port');
}

export function assertUser(user: string): void {
  if (!SSH_USER.test(user)) throw new Error('Invalid SSH user');
}

export function assertHostKey(hostKey: string): void {
  if (!HOST_KEY.test(hostKey)) throw new Error('Invalid host key');
}
