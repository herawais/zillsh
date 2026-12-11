// Lists a public HTTPS repository's branches from the control plane, with
// git's smart HTTP ref advertisement: no git binary, nothing written to disk.
// The address rules are delivery's (monitoring/targets.ts): in production
// HTTPS only and no private address, with the host resolved once and the
// connection made to the address checked. Development allows any address.
// At most 10 s in all, and redirects only within the same origin.
import {
  request as httpRequest,
  type IncomingMessage,
  type RequestOptions,
} from 'node:http';
import { request as httpsRequest } from 'node:https';
import {
  DeliveryError,
  pinned,
  PRIVATE_ADDRESS,
  resolveTarget,
  type Target,
} from '../monitoring/targets.js';
import {
  type BranchListing,
  type ListingProblem,
  ListingError,
  RefAdvertisement,
} from './git-refs.js';

export const LISTING_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const ADVERTISEMENT = 'application/x-git-upload-pack-advertisement';

/** Rejects only with a ListingError. */
export async function listHttpBranches(
  url: string,
  production: boolean,
  timeoutMs = LISTING_TIMEOUT_MS,
): Promise<BranchListing> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ListingError('timeout'));
    }, timeoutMs);
  });
  try {
    // A race, as the DNS lookup can't be aborted.
    return await Promise.race([
      fetchListing(url, production, controller.signal),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchListing(
  url: string,
  production: boolean,
  signal: AbortSignal,
): Promise<BranchListing> {
  const start = new URL(
    `${url.replace(/\/+$/, '')}/info/refs?service=git-upload-pack`,
  );
  let location = start;
  for (let hops = 0; ; hops++) {
    const res = await get(await check(location.href, production), signal);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      let next: URL;
      try {
        next = new URL(res.headers.location, location);
      } catch {
        throw new ListingError('not_found');
      }
      // A repository that moved to another host is not followed there.
      if (hops >= MAX_REDIRECTS || next.origin !== start.origin)
        throw new ListingError('not_found');
      location = next;
      continue;
    }
    const problem: ListingProblem | null =
      status === 401 || status === 403
        ? 'private_https'
        : status === 404 || status === 410
          ? 'not_found'
          : status !== 200
            ? 'unreachable'
            : // A dumb HTTP server, or a web page: no git repository there.
              !res.headers['content-type']?.startsWith(ADVERTISEMENT)
              ? 'not_found'
              : null;
    if (problem) {
      res.destroy();
      throw new ListingError(problem);
    }
    return read(res);
  }
}

/** The URL's host, resolved and checked once. */
async function check(url: string, production: boolean): Promise<Target> {
  try {
    return await resolveTarget(url, production);
  } catch (error) {
    if (error instanceof DeliveryError && error.message === PRIVATE_ADDRESS)
      throw new ListingError('private_address');
    throw new ListingError('not_found'); // no such host
  }
}

function get(target: Target, signal: AbortSignal): Promise<IncomingMessage> {
  const send = target.url.protocol === 'https:' ? httpsRequest : httpRequest;
  const options: RequestOptions = {
    method: 'GET',
    // Smart HTTP servers expect a git client.
    headers: { 'User-Agent': 'git/2.0 (Zillsh)', Accept: '*/*' },
    lookup: pinned(target.address),
    // A connection of its own: never a pooled one, whatever address it went to.
    agent: false,
    signal,
  };
  return new Promise((resolve, reject) => {
    const req = send(target.url, options, resolve);
    // TLS, refused connections and resets alike: Node's messages name the host.
    req.on('error', () => reject(new ListingError('unreachable')));
    req.end();
  });
}

/** Reads the advertisement up to the flush that ends the refs, then hangs up. */
function read(res: IncomingMessage): Promise<BranchListing> {
  const parser = new RefAdvertisement(true);
  return new Promise((resolve, reject) => {
    const fail = (problem: ListingProblem) => {
      res.destroy();
      reject(new ListingError(problem));
    };
    res.on('data', (chunk: Buffer) => {
      try {
        if (!parser.push(chunk)) return;
      } catch {
        return fail('not_found'); // not a ref advertisement
      }
      res.destroy();
      resolve(parser.listing());
    });
    res.on('end', () => fail('not_found'));
    res.on('error', () => fail('unreachable'));
    res.on('close', () => fail('unreachable'));
  });
}
