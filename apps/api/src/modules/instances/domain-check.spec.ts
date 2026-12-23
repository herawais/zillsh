import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createTlsServer } from 'node:tls';
import {
  allCloudflare,
  CLOUDFLARE_IPV4,
  CLOUDFLARE_IPV6,
  isCloudflareAddress,
} from './cloudflare-ranges.js';
import {
  behindProxy,
  CHECK_PATH,
  checkDomain,
  PROXY_HINTS,
  readCertificateExpiry,
} from './domain-check.js';
import type { DomainCheck } from './entities.js';

const ID = 'k3x9m2pa';
const NAME = 'www.acme.test';
const local = async () => ['127.0.0.1'];
/** Not behind Cloudflare's proxy. */
const PLAIN = { proxied: false, hint: null };

function listen(server: Server | ReturnType<typeof createTlsServer>) {
  return new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve((server.address() as AddressInfo).port),
    ),
  );
}

describe('Check DNS', () => {
  let answer: (path: string, host: string) => [number, string] | null;
  let server: Server;
  let port: number;
  const check = (over: Partial<Parameters<typeof checkDomain>[2]> = {}) =>
    checkDomain(NAME, ID, {
      production: false,
      resolve: local,
      port,
      ...over,
    });

  beforeAll(async () => {
    server = createServer((req, res) => {
      const reply = answer(req.url ?? '', req.headers.host ?? '');
      if (!reply) return; // never answers
      res.writeHead(reply[0], {
        'Content-Type': 'text/plain',
        Location: 'https://elsewhere.test/',
      });
      res.end(reply[1]);
    });
    port = await listen(server);
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it("is points_here when the domain answers with the instance's id", async () => {
    let asked = '';
    answer = (path, host) => {
      asked = `${host}${path}`;
      return [200, `${ID}\n`];
    };
    expect(await check()).toEqual({
      ...PLAIN,
      result: 'points_here',
      addresses: ['127.0.0.1'],
      message: null,
    });
    expect(asked).toBe(`${NAME}:${port}${CHECK_PATH}`);
  });

  it('is elsewhere when another site or instance answers, and follows no redirect', async () => {
    answer = () => [404, 'Not found'];
    expect(await check()).toEqual({
      ...PLAIN,
      result: 'elsewhere',
      addresses: ['127.0.0.1'],
      message: 'Another site answers at this domain (HTTP 404).',
    });
    answer = () => [301, ''];
    expect((await check()).message).toBe(
      'Another site answers at this domain (HTTP 301).',
    );
    answer = () => [200, 'zz9x8y7w'];
    expect(await check()).toMatchObject({
      result: 'elsewhere',
      message: 'Another Zillsh instance answers at this domain.',
    });
  });

  it('is not_found when DNS has no address for it', async () => {
    const nxdomain = Object.assign(new Error('queryA ENOTFOUND'), {
      code: 'ENOTFOUND',
    });
    expect(await check({ resolve: () => Promise.reject(nxdomain) })).toEqual({
      ...PLAIN,
      result: 'not_found',
      addresses: [],
      message: null,
    });
    expect(await check({ resolve: async () => [] })).toMatchObject({
      result: 'not_found',
    });
  });

  it('is private in production for a private address, without connecting', async () => {
    let connected = false;
    answer = () => {
      connected = true;
      return [200, ID];
    };
    expect(await check({ production: true })).toEqual({
      ...PLAIN,
      result: 'private',
      addresses: [],
      message: "It points at a private address, which Zillsh doesn't check.",
    });
    expect(connected).toBe(false);
    // Any one private address is enough.
    expect(
      await check({
        production: true,
        resolve: async () => ['203.0.113.5', '10.0.0.2'],
      }),
    ).toMatchObject({ result: 'private' });
  });

  it.each([
    ['10.1.2.3', 'error'],
    ['172.31.0.9', 'error'],
    ['192.168.1.5', 'error'],
    ['fd12::1', 'error'],
    ['172.32.0.1', 'error'],
    ['127.0.0.1', 'private'],
    ['169.254.169.254', 'private'],
    ['100.100.100.200', 'private'],
    ['::ffff:169.254.169.254', 'private'],
    ['::1', 'private'],
    ['fe80::1', 'private'],
  ])(
    'tries an internal network for the cluster, and no other private address: %s is %s',
    async (address, result) => {
      // Nothing answers there: error means that it was tried.
      const options = {
        production: true,
        resolve: async () => [address],
        timeoutMs: 50,
      };
      expect(await check({ ...options, internal: true })).toMatchObject({
        result,
      });
      if (address !== '172.32.0.1')
        expect(await check(options)).toMatchObject({ result: 'private' });
    },
  );

  it('is error, in one plain line, when nothing answers', async () => {
    const closed = createServer();
    const free = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
    expect(await check({ port: free })).toEqual({
      ...PLAIN,
      result: 'error',
      addresses: ['127.0.0.1'],
      message: `127.0.0.1 refused the connection on port ${free}.`,
    });

    answer = () => null;
    expect(await check({ timeoutMs: 300 })).toEqual({
      ...PLAIN,
      result: 'error',
      addresses: ['127.0.0.1'],
      message: `No answer on port ${port} in 0.3 seconds.`,
    });

    const servfail = Object.assign(new Error('queryA ESERVFAIL'), {
      code: 'ESERVFAIL',
    });
    expect(await check({ resolve: () => Promise.reject(servfail) })).toEqual({
      ...PLAIN,
      result: 'error',
      addresses: [],
      message: "DNS didn't answer for this domain. Try again later.",
    });
  });

  it('connects to an IPv4 address first', async () => {
    answer = () => [200, ID];
    expect(await check({ resolve: async () => ['::1', '127.0.0.1'] })).toEqual({
      ...PLAIN,
      result: 'points_here',
      addresses: ['::1', '127.0.0.1'],
      message: null,
    });
  });
});

describe("Cloudflare's ranges", () => {
  it('knows the pinned IPv4 ranges, edges included', () => {
    expect(CLOUDFLARE_IPV4).toHaveLength(15);
    for (const ip of [
      '104.16.0.0',
      '104.23.255.255',
      '172.67.12.34',
      '173.245.48.1',
      '131.0.75.255',
      '198.41.255.1',
    ])
      expect(isCloudflareAddress(ip), ip).toBe(true);
    for (const ip of [
      '104.15.255.255',
      '104.28.0.0',
      '173.245.64.0',
      '131.0.76.0',
      '203.0.113.5',
      '127.0.0.1',
      '1.1.1.1',
    ])
      expect(isCloudflareAddress(ip), ip).toBe(false);
  });

  it('knows the pinned IPv6 ranges, and an IPv4 one inside IPv6', () => {
    expect(CLOUDFLARE_IPV6).toHaveLength(7);
    for (const ip of [
      '2606:4700::6810:84e5',
      '2606:4700:ffff::1',
      '2400:cb00:2049::1',
      '2a06:98c7:ffff::1',
      '2c0f:f248::1',
      '::ffff:104.16.132.229',
    ])
      expect(isCloudflareAddress(ip), ip).toBe(true);
    for (const ip of [
      '2606:4701::1',
      '2a06:98c8::1',
      '2001:db8::1',
      '::1',
      '::ffff:127.0.0.1',
      'not an address',
    ])
      expect(isCloudflareAddress(ip), ip).toBe(false);
  });

  it('counts a domain as proxied only when every address is Cloudflare’s', () => {
    expect(allCloudflare(['104.16.132.229', '2606:4700::6810:84e5'])).toBe(
      true,
    );
    expect(allCloudflare(['104.16.132.229', '203.0.113.5'])).toBe(false);
    expect(allCloudflare([])).toBe(false);
  });
});

describe('Check DNS behind Cloudflare’s proxy', () => {
  const PROXY = ['104.16.132.229', '2606:4700::6810:84e5'];
  const raw = (
    result: DomainCheck['result'],
    addresses: string[],
    message: string | null = null,
  ): DomainCheck => ({ result, addresses, message });

  it('is behind_cloudflare when the check fails at Cloudflare’s addresses, with a hint for each case', () => {
    const elsewhere = raw(
      'elsewhere',
      PROXY,
      'Another site answers at this domain (HTTP 526).',
    );
    expect(behindProxy(elsewhere, false)).toEqual({
      result: 'behind_cloudflare',
      addresses: PROXY,
      message: 'Another site answers at this domain (HTTP 526).',
      proxied: true,
      hint: 'Set this record to "DNS only" in Cloudflare until its certificate is issued, or add a Cloudflare token that can edit its zone in Settings → Integrations.',
    });
    expect(behindProxy(elsewhere, true)).toMatchObject({
      result: 'behind_cloudflare',
      proxied: true,
      hint: "The team's Cloudflare token can edit this domain's zone: its certificate comes through Cloudflare's DNS at the next domains run.",
    });
    const timedOut = raw('error', PROXY, 'No answer on port 80 in 10 seconds.');
    expect(behindProxy(timedOut, false)).toMatchObject({
      result: 'behind_cloudflare',
      message: 'No answer on port 80 in 10 seconds.',
      hint: PROXY_HINTS.uncovered,
    });
    expect(PROXY_HINTS.cluster).toBe(
      'Set this record to "DNS only" in Cloudflare until its certificate is issued.',
    );
  });

  it('stays points_here when the check reaches the instance, with proxied', () => {
    expect(behindProxy(raw('points_here', PROXY), false)).toEqual({
      result: 'points_here',
      addresses: PROXY,
      message: null,
      proxied: true,
      hint: null,
    });
  });

  it('changes nothing when any address is not Cloudflare’s', () => {
    const mixed = raw('elsewhere', ['104.16.132.229', '203.0.113.5'], 'x');
    expect(behindProxy(mixed, true)).toEqual({ ...mixed, ...PLAIN });
    for (const check of [
      raw('not_found', []),
      raw('private', []),
      raw('error', [], "DNS didn't answer for this domain. Try again later."),
      raw('points_here', ['203.0.113.5']),
    ])
      expect(behindProxy(check, true)).toEqual({ ...check, ...PLAIN });
  });
});

describe('the expiry probe', () => {
  let dir: string;
  let server: ReturnType<typeof createTlsServer>;
  let port: number;
  let notAfter: Date;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'zillsh-probe-'));
    const key = join(dir, 'key.pem');
    const cert = join(dir, 'cert.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-keyout',
        key,
        '-out',
        cert,
        '-days',
        '30',
        '-subj',
        `/CN=${NAME}`,
        '-addext',
        `subjectAltName=DNS:${NAME}`,
      ],
      { stdio: 'pipe' },
    );
    const enddate = execFileSync('openssl', [
      'x509',
      '-in',
      cert,
      '-noout',
      '-enddate',
    ])
      .toString()
      .trim()
      .replace('notAfter=', '');
    notAfter = new Date(enddate);
    server = createTlsServer({
      key: readFileSync(key),
      cert: readFileSync(cert),
    });
    port = await listen(server);
  });
  afterAll(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads the expiry of the certificate the domain serves, trusted or not', async () => {
    const expiry = await readCertificateExpiry(NAME, {
      production: false,
      resolve: local,
      port,
    });
    expect(expiry.getTime()).toBe(notAfter.getTime());
  });

  it("refuses another name's certificate", async () => {
    await expect(
      readCertificateExpiry('shop.acme.test', {
        production: false,
        resolve: local,
        port,
      }),
    ).rejects.toThrow('The certificate is for another name');
  });

  it('follows delivery’s address rules in production', async () => {
    await expect(
      readCertificateExpiry(NAME, { production: true, resolve: local, port }),
    ).rejects.toThrow(/private/i);
  });
});
