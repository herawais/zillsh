// What Zillsh learns about a domain from the control plane (decision 0009):
// whether it reaches its instance (Check DNS), and the certificate it serves
// (the daily expiry probe). Delivery's address rules apply (monitoring/
// targets.ts): the name is resolved once, no private address in production,
// the connection goes to the address checked, no redirects, 10 s in all.
import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { request } from 'node:http';
import { isIPv4 } from 'node:net';
import { checkServerIdentity, connect } from 'node:tls';
import {
  isInternalAddress,
  isPrivateAddress,
  pinned,
  resolveHost,
} from '../monitoring/targets.js';
import { allCloudflare } from './cloudflare-ranges.js';
import type { DomainCheck } from './entities.js';

/** Every domain's site answers this on port 80 with the instance's id (T-083). */
export const CHECK_PATH = '/.well-known/zillsh-check';
export const NETWORK_TIMEOUT_MS = 10_000;
/** The id is 8 characters; anything much longer isn't the answer. */
const MAX_BODY = 1024;

export type Resolve = (host: string) => Promise<string[]>;

/**
 * The system resolver: every address of a name. A provider, so the deploy
 * spec can point zill.test names, which resolve nowhere, at the test server.
 */
@Injectable()
export class DnsResolver {
  async resolve(host: string): Promise<string[]> {
    return (await lookup(host, { all: true })).map((a) => a.address);
  }
}

export interface NetworkOptions {
  /** NODE_ENV is production: private addresses are refused. */
  production: boolean;
  /** For the cluster, whose Ingress may be on an internal network: its addresses are checked too. */
  internal?: boolean;
  resolve: Resolve;
  /** Tests only: 80 for the check, 443 for the probe. */
  port?: number;
  timeoutMs?: number;
}

/** DNS has no address for the name, as opposed to DNS not answering. */
const NO_SUCH_NAME = new Set(['ENOTFOUND', 'ENODATA', 'EAI_NONAME']);

/** IPv4 first: a control plane without IPv6 still reaches a server that has both. */
const preferred = (addresses: string[]) =>
  addresses.find((a) => isIPv4(a)) ?? addresses[0];

/** Runs `work` with a deadline; on timeout, aborts it and settles with `late()`, or what it throws. */
async function within<T>(
  timeoutMs: number,
  work: (signal: AbortSignal) => Promise<T>,
  late: () => T,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      try {
        resolve(late());
      } catch (error) {
        reject(error as Error);
      }
    }, timeoutMs);
  });
  try {
    // A race, as a DNS lookup can't be aborted.
    return await Promise.race([work(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Check DNS's hints behind Cloudflare's proxy (decision 0012, M21). */
export const PROXY_HINTS = {
  covered:
    "The team's Cloudflare token can edit this domain's zone: its certificate comes through Cloudflare's DNS at the next domains run.",
  uncovered:
    'Set this record to "DNS only" in Cloudflare until its certificate is issued, or add a Cloudflare token that can edit its zone in Settings → Integrations.',
  /** In the cluster, whose certificates never use the team's token. */
  cluster:
    'Set this record to "DNS only" in Cloudflare until its certificate is issued.',
};

/**
 * Check DNS: `GET http://<name>/.well-known/zillsh-check` at the address DNS
 * gives. `points_here` when the answer is the instance's id. When every
 * address is Cloudflare's, `proxied`; and when the check doesn't reach the
 * instance, `behind_cloudflare`, with a hint that depends on whether the
 * team's Cloudflare token can edit the domain's zone (`covered`). Never rejects.
 */
export async function checkDomain(
  name: string,
  instanceId: string,
  options: NetworkOptions & { covered?: boolean },
): Promise<DomainCheck> {
  return behindProxy(
    await reach(name, instanceId, options),
    options.covered ?? false,
  );
}

/** A check's answer, given Cloudflare's addresses: see checkDomain. */
export function behindProxy(check: DomainCheck, covered: boolean): DomainCheck {
  const proxied = allCloudflare(check.addresses);
  if (proxied && (check.result === 'elsewhere' || check.result === 'error'))
    return {
      ...check,
      result: 'behind_cloudflare',
      proxied,
      hint: covered ? PROXY_HINTS.covered : PROXY_HINTS.uncovered,
    };
  return { ...check, proxied, hint: null };
}

function reach(
  name: string,
  instanceId: string,
  {
    production,
    internal = false,
    resolve,
    port = 80,
    timeoutMs = NETWORK_TIMEOUT_MS,
  }: NetworkOptions,
): Promise<DomainCheck> {
  let addresses: string[] | null = null;
  const seconds = timeoutMs / 1000;
  return within(
    timeoutMs,
    async (signal) => {
      try {
        addresses = await resolve(name);
      } catch (error) {
        const { code } = error as { code?: string };
        if (code && NO_SUCH_NAME.has(code))
          return { result: 'not_found', addresses: [], message: null };
        return {
          result: 'error',
          addresses: [],
          message: "DNS didn't answer for this domain. Try again later.",
        };
      }
      if (!addresses.length)
        return { result: 'not_found', addresses: [], message: null };
      if (
        production &&
        addresses.some(
          (a) => isPrivateAddress(a) && !(internal && isInternalAddress(a)),
        )
      )
        return {
          result: 'private',
          addresses: [],
          message:
            "It points at a private address, which Zillsh doesn't check.",
        };
      const found = addresses;
      const address = preferred(found);
      const answer = await get(name, address, port, signal);
      if ('error' in answer)
        return { result: 'error', addresses: found, message: answer.error };
      if (answer.status === 200 && answer.body.trim() === instanceId)
        return { result: 'points_here', addresses: found, message: null };
      return {
        result: 'elsewhere',
        addresses: found,
        message: /^[a-z0-9]{8}$/.test(answer.body.trim())
          ? 'Another Zillsh instance answers at this domain.'
          : `Another site answers at this domain (HTTP ${answer.status}).`,
      };
    },
    () =>
      addresses === null
        ? {
            result: 'error',
            addresses: [],
            message: `DNS didn't answer in ${seconds} seconds.`,
          }
        : {
            result: 'error',
            addresses,
            message: `No answer on port ${port} in ${seconds} seconds.`,
          },
  );
}

/** One GET to the address, the name as Host. Reads at most MAX_BODY bytes. */
function get(
  name: string,
  address: string,
  port: number,
  signal: AbortSignal,
): Promise<{ status: number; body: string } | { error: string }> {
  return new Promise((resolve) => {
    const req = request(
      `http://${name}:${port}${CHECK_PATH}`,
      {
        headers: { 'User-Agent': 'Zillsh', Accept: 'text/plain' },
        lookup: pinned(address),
        // A connection of its own: never a pooled one, whatever address it went to.
        agent: false,
        signal,
      },
      (res) => {
        let body = '';
        const done = () => {
          res.destroy();
          resolve({ status: res.statusCode ?? 0, body });
        };
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
          if (body.length >= MAX_BODY) done();
        });
        res.on('end', done);
        res.on('error', done);
      },
    );
    // Node's messages name the host and address: say it in Zillsh's words.
    req.on('error', (error: NodeJS.ErrnoException) =>
      resolve({
        error:
          error.code === 'ECONNREFUSED'
            ? `${address} refused the connection on port ${port}.`
            : `Could not connect to ${address} on port ${port}.`,
      }),
    );
    req.end();
  });
}

/** Why the probe couldn't read a certificate, in safe words. */
export class ProbeError extends Error {
  override name = 'ProbeError';
}

/**
 * The expiry (notAfter) of the certificate `name` serves on port 443, read
 * over TLS with SNI. Any certificate is read, trusted or not, but only one
 * for this name counts: another name's is the server's default, not ours.
 * Rejects with a ProbeError, or resolveHost's DeliveryError.
 */
export function readCertificateExpiry(
  name: string,
  {
    production,
    resolve,
    port = 443,
    timeoutMs = NETWORK_TIMEOUT_MS,
  }: NetworkOptions,
): Promise<Date> {
  return within<Date>(
    timeoutMs,
    async (signal) =>
      peerExpiry(
        name,
        await resolveHost(name, production, resolve),
        port,
        signal,
      ),
    () => {
      throw new ProbeError(`Timed out after ${timeoutMs / 1000} s`);
    },
  );
}

function peerExpiry(
  name: string,
  address: string,
  port: number,
  signal: AbortSignal,
): Promise<Date> {
  return new Promise((resolve, reject) => {
    const socket = connect({
      host: address,
      port,
      servername: name,
      // Read whatever it serves: an untrusted or expired one has an expiry too.
      rejectUnauthorized: false,
    });
    const fail = (message: string) => {
      socket.destroy();
      reject(new ProbeError(message));
    };
    signal.addEventListener('abort', () => fail('Timed out'), { once: true });
    socket.once('error', () => fail('Could not connect'));
    socket.once('secureConnect', () => {
      const certificate = socket.getPeerCertificate();
      socket.end();
      if (!certificate?.valid_to) return fail('No certificate');
      if (checkServerIdentity(name, certificate))
        return fail('The certificate is for another name');
      const expiry = new Date(certificate.valid_to);
      if (Number.isNaN(expiry.getTime())) return fail('No certificate');
      resolve(expiry);
    });
  });
}
