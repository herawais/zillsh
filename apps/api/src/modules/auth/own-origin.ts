/**
 * Whether a change's `Origin` is this dashboard's: its host name is `host`'s,
 * the host the request was sent to. Host names only: a session cookie knows
 * no port and no scheme either, and a proxy in front may change both. An
 * `Origin` that is no address, `null` included, is never the dashboard's.
 */
export function ownOrigin(origin: string, host: string | undefined): boolean {
  try {
    return new URL(origin).hostname === new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
}
