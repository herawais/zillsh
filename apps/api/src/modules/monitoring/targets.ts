// Where a destination's messages may go, and how they get there. A URL is
// chosen by a team owner and fetched from the control plane, so in production
// it must be HTTPS and must not reach a private, loopback, link-local,
// multicast or reserved address. The host is resolved once, and the connection goes to the address
// that was checked: a DNS answer that changes in between can't redirect it.
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, isIPv6, type LookupFunction } from 'node:net';

/** Why a delivery failed, in words safe to store and show: never the URL or a response body. */
export class DeliveryError extends Error {
  override name = 'DeliveryError';
}

const TIMEOUT_MS = 10_000;

/** resolveTarget's refusal of a private address, which callers may tell apart. */
export const PRIVATE_ADDRESS = 'Points at a private address';

const V4_RANGES: [string, number][] = [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['192.168.0.0', 16],
  ['172.16.0.0', 12],
  ['169.254.0.0', 16],
  ['0.0.0.0', 8],
  ['100.64.0.0', 10],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, 255.255.255.255 included
  ['198.18.0.0', 15], // benchmarking
  ['192.0.0.0', 24], // IETF protocol assignments
];
/** An IPv4 address as the two hex groups it takes inside an IPv6 address. */
const hexGroups = (ipv4: string) => {
  const [a, b, c, d] = ipv4.split('.').map(Number);
  return `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
};
const blocked = new BlockList();
for (const [network, prefix] of V4_RANGES) {
  blocked.addSubnet(network, prefix, 'ipv4');
  // The same range inside IPv6, which BlockList compares as bytes, so any spelling is caught:
  // IPv4-mapped (::ffff:a.b.c.d), NAT64 (64:ff9b::a.b.c.d) and 6to4 (2002:, then the IPv4 in bits 16 to 47).
  // NAT64 and 6to4 are refused only for these ranges: through them, a public IPv4 host is fine.
  blocked.addSubnet(`::ffff:${network}`, 96 + prefix, 'ipv6');
  blocked.addSubnet(`64:ff9b::${hexGroups(network)}`, 96 + prefix, 'ipv6');
  blocked.addSubnet(`2002:${hexGroups(network)}::`, 16 + prefix, 'ipv6');
}
blocked.addAddress('::', 'ipv6');
blocked.addAddress('::1', 'ipv6');
blocked.addSubnet('fc00::', 7, 'ipv6');
blocked.addSubnet('fe80::', 10, 'ipv6');
blocked.addSubnet('ff00::', 8, 'ipv6'); // multicast
blocked.addSubnet('100::', 64, 'ipv6'); // discard
blocked.addSubnet('2001::', 32, 'ipv6'); // Teredo

/**
 * Private, loopback, link-local, multicast, reserved or unspecified, or such
 * an IPv4 address inside IPv6. Anything that isn't an IP address counts too.
 */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  try {
    if (family === 4) return blocked.check(ip, 'ipv4');
    if (family === 6) return blocked.check(ip, 'ipv6');
  } catch {
    // An address BlockList can't read (a zone id, say) is refused.
  }
  return true;
}

const internal = new BlockList();
internal.addSubnet('10.0.0.0', 8, 'ipv4');
internal.addSubnet('172.16.0.0', 12, 'ipv4');
internal.addSubnet('192.168.0.0', 16, 'ipv4');
internal.addSubnet('fc00::', 7, 'ipv6');

/**
 * An address of an ordinary internal network. Of the private ones only these:
 * never loopback, nor link-local, where clouds keep their machines' credentials.
 */
export function isInternalAddress(ip: string): boolean {
  const family = isIP(ip);
  return family !== 0 && internal.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

/** A URL's host, resolved and checked: send to `address`, and to nothing else. */
export interface Target {
  url: URL;
  address: string;
}

type Resolve = (host: string) => Promise<string[]>;
const resolveAll: Resolve = async (host) =>
  (await dnsLookup(host, { all: true })).map((a) => a.address);

/** Checks what can be checked without the network: the URL's form and scheme. */
export function parseTarget(url: string, production: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new DeliveryError('Not a valid URL');
  }
  if (production && parsed.protocol !== 'https:')
    throw new DeliveryError('Must use HTTPS');
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    throw new DeliveryError('Must use HTTP or HTTPS');
  return parsed;
}

/**
 * Resolves the URL's host once. In production, refuses it when any of its
 * addresses is private. Development allows any address, for local test receivers.
 */
export async function resolveTarget(
  url: string,
  production: boolean,
  resolve: Resolve = resolveAll,
): Promise<Target> {
  const parsed = parseTarget(url, production);
  return {
    url: parsed,
    address: await resolveHost(parsed.hostname, production, resolve),
  };
}

/**
 * Resolves a host name once, and returns the address to connect to. In
 * production, refuses it when any of its addresses is private. Also used for
 * the SSH hosts of git repositories (instances/git-ssh.ts).
 */
export async function resolveHost(
  hostname: string,
  production: boolean,
  resolve: Resolve = resolveAll,
): Promise<string> {
  const host = hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch {
    throw new DeliveryError('Could not resolve the host');
  }
  if (!addresses.length) throw new DeliveryError('Could not resolve the host');
  if (production && addresses.some(isPrivateAddress))
    throw new DeliveryError(PRIVATE_ADDRESS);
  return addresses[0];
}

/** Hands the connection the checked address, whatever the host name would resolve to now. */
export const pinned =
  (address: string): LookupFunction =>
  (_host, options, callback) => {
    const family = isIPv6(address) ? 6 : 4;
    if (options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };

const CERTIFICATE =
  /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|ALTNAME|HOSTNAME_MISMATCH/;

/** A network error in safe words: Node's own messages name the host and address. */
function reason(error: unknown): string {
  const { name, code } = error as { name?: string; code?: string };
  if (name === 'TimeoutError' || name === 'AbortError')
    return `Timed out after ${TIMEOUT_MS / 1000} s`;
  if (code && CERTIFICATE.test(code)) return 'Certificate not trusted';
  return 'Could not connect';
}

/**
 * POSTs to the checked address, with the URL's host name in the Host header
 * and for TLS, which still verifies the certificate against it. Follows no
 * redirect, gives up after 10 s, and reads no response body. Resolves with
 * the status code; rejects only with a DeliveryError.
 */
export function post(
  target: Target,
  headers: Record<string, string>,
  body: string,
): Promise<number> {
  const send = target.url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      target.url,
      {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Length': String(Buffer.byteLength(body)),
        },
        lookup: pinned(target.address),
        // A connection of its own: never a pooled one, whatever address it went to.
        agent: false,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      (res) => {
        res.on('error', () => undefined); // the body is discarded; its errors don't matter
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', (error) => reject(new DeliveryError(reason(error))));
    req.end(body);
  });
}

/** Scheme, host, and the URL's last 4 characters: shown in place of the URL. */
export function urlHint(url: string): string {
  try {
    const { protocol, host, pathname, search } = new URL(url);
    const rest = pathname + search;
    const tail =
      rest.length > 5 ? `/…/${rest.slice(-4)}` : rest === '/' ? '' : rest;
    return `${protocol}//${host}${tail}`;
  } catch {
    return `…${url.slice(-4)}`;
  }
}
