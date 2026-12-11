import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
} from 'node:http';
import {
  createServer as createHttpsServer,
  type Server as HttpsServer,
} from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import {
  DeliveryError,
  isPrivateAddress,
  parseTarget,
  post,
  resolveTarget,
  urlHint,
} from './targets.js';

const portOf = (server: { address(): unknown }) =>
  (server.address() as AddressInfo).port;
const listen = (server: HttpServer) =>
  new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

describe('target rules', () => {
  it('recognises private, loopback and link-local addresses, IPv4-mapped ones in either spelling too', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.1.1',
      '172.16.0.1',
      '172.31.255.255',
      '169.254.169.254',
      '0.0.0.0',
      '100.64.0.1',
      '100.127.255.255',
      '::',
      '::1',
      'fd00::1',
      'fc00::1',
      'fe80::1',
      'febf::1',
      // Every IPv4 range, mapped: today's rule missed 172.16/12, 100.64/10 and 0/8.
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:192.168.0.1',
      '::ffff:169.254.169.254',
      '::ffff:172.16.0.1',
      '::ffff:100.64.0.1',
      '::ffff:0.0.0.1',
      '::ffff:7f00:1', // 127.0.0.1, as new URL() writes it
      '::ffff:ac10:1', // 172.16.0.1
      'not an address',
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of [
      '8.8.8.8',
      '1.1.1.1',
      '172.32.0.1',
      '100.128.0.1',
      '192.169.0.1',
      '2606:4700::1111',
      '::ffff:8.8.8.8',
      'fec0::1',
    ])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('refuses multicast, reserved and special-purpose ranges, and a refused IPv4 address inside NAT64 or 6to4', () => {
    for (const ip of [
      // Each IPv4 range, plain and mapped.
      '224.0.0.1',
      '239.255.255.255',
      '::ffff:224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
      '::ffff:255.255.255.255',
      '198.18.0.1',
      '198.19.255.255',
      '::ffff:198.18.0.1',
      '192.0.0.1',
      '192.0.0.255',
      '::ffff:192.0.0.1',
      // IPv6: multicast, discard, Teredo.
      'ff02::1',
      'ffff::1',
      '100::1',
      '100::ffff:ffff:ffff:ffff',
      '2001::1',
      '2001:0:ffff:ffff::1',
      // NAT64, in either spelling.
      '64:ff9b::10.0.0.1',
      '64:ff9b::a00:1', // 10.0.0.1
      '64:ff9b::127.0.0.1',
      '64:ff9b::224.0.0.1',
      '64:ff9b::198.18.0.1',
      // 6to4: the IPv4 address follows 2002:, whatever comes after it.
      '2002:a00:1::', // 10.0.0.1
      '2002:a00:1:1234::5',
      '2002:7f00:1::1', // 127.0.0.1
      '2002:c0a8:101::1', // 192.168.1.1
      '2002:e000:1::1', // 224.0.0.1
      '2002:ffff:ffff::1', // 255.255.255.255
      '2002:c612:1::1', // 198.18.0.1
      '2002:c000:1::1', // 192.0.0.1
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of [
      '223.255.255.255', // just below multicast; nothing lies above 240.0.0.0/4
      '198.17.255.255',
      '198.20.0.1',
      '192.0.1.1',
      'fe00::1', // below ff00::/8
      '100:0:0:1::1',
      '2001:1::1',
      '2001:4860:4860::8888',
      // Through NAT64 and 6to4, a public IPv4 host is fine.
      '64:ff9b::8.8.8.8',
      '64:ff9b::808:808',
      '64:ff9b::1.1.1.1',
      '2002:808:808::1', // 8.8.8.8
      '2002:101:101::1', // 1.1.1.1
    ])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('in production, needs HTTPS', () => {
    expect(() => parseTarget('http://hooks.example.com/x', true)).toThrow(
      new DeliveryError('Must use HTTPS'),
    );
    expect(() => parseTarget('ftp://hooks.example.com/x', false)).toThrow(
      'Must use HTTP or HTTPS',
    );
    expect(() => parseTarget('https://', true)).toThrow('Not a valid URL');
    expect(parseTarget('http://127.0.0.1:9999/hook', false).port).toBe('9999');
  });

  it('in production, refuses a host when any address it resolves to is private', async () => {
    const answers = (...addresses: string[]) => {
      const resolve = vi.fn(async () => addresses);
      return resolve;
    };
    for (const addresses of [
      ['10.0.0.5'],
      ['93.184.215.14', '192.168.1.10'],
      ['::ffff:172.16.0.1'],
      ['::1'],
    ])
      await expect(
        resolveTarget(
          'https://hooks.example.com/x',
          true,
          answers(...addresses),
        ),
      ).rejects.toThrow(new DeliveryError('Points at a private address'));
    // An address in the URL is checked as it is, without resolving.
    const unused = answers('93.184.215.14');
    for (const url of [
      'https://127.0.0.1/x',
      'https://169.254.169.254/latest',
      'https://[::1]/x',
      'https://[::ffff:127.0.0.1]/x',
      'https://[::ffff:172.16.0.1]/x',
      'https://2130706433/x', // 127.0.0.1, as a number
    ])
      await expect(resolveTarget(url, true, unused), url).rejects.toThrow(
        'Points at a private address',
      );
    expect(unused).not.toHaveBeenCalled();
    await expect(
      resolveTarget('https://hooks.example.com/x', true, async () => {
        throw new Error('getaddrinfo ENOTFOUND hooks.example.com');
      }),
    ).rejects.toThrow(new DeliveryError('Could not resolve the host'));
    // A public host is resolved once; its first address is the one connected to.
    const resolve = answers('93.184.215.14', '93.184.215.15');
    const target = await resolveTarget(
      'https://hooks.example.com/x',
      true,
      resolve,
    );
    expect(target.address).toBe('93.184.215.14');
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith('hooks.example.com');
  });

  it('in development, allows local test receivers', async () => {
    await expect(
      resolveTarget('http://127.0.0.1:9999/hook', false),
    ).resolves.toMatchObject({ address: '127.0.0.1' });
    await expect(
      resolveTarget('http://receiver.test/hook', false, async () => [
        '10.0.0.5',
      ]),
    ).resolves.toMatchObject({ address: '10.0.0.5' });
  });

  describe('posting', () => {
    const received: { host?: string; url?: string; body: string }[] = [];
    let status = 204;
    const server = createServer((req: IncomingMessage, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        received.push({ host: req.headers.host, url: req.url, body });
        if (status === 302) res.setHeader('Location', 'http://127.0.0.1:1/');
        res.writeHead(status).end('a body that is never read');
      });
    });
    beforeAll(() => listen(server));
    afterAll(() => server.close());
    beforeEach(() => {
      received.length = 0;
      status = 204;
    });

    it('connects to the checked address, never resolving the host again', async () => {
      // receiver.invalid resolves nowhere: only the checked address can be reached.
      const resolve = vi.fn(async () => ['127.0.0.1']);
      const target = await resolveTarget(
        `http://receiver.invalid:${portOf(server)}/in?k=1`,
        false,
        resolve,
      );
      expect(await post(target, { 'X-Test': '1' }, '{"a":1}')).toBe(204);
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(received).toEqual([
        {
          host: `receiver.invalid:${portOf(server)}`,
          url: '/in?k=1',
          body: '{"a":1}',
        },
      ]);
    });

    it('answers with the status, following no redirect', async () => {
      const target = await resolveTarget(
        `http://127.0.0.1:${portOf(server)}/hook`,
        false,
      );
      status = 404;
      expect(await post(target, {}, '{}')).toBe(404);
      status = 302;
      expect(await post(target, {}, '{}')).toBe(302);
      expect(received).toHaveLength(2);
    });

    it('fails in words that name no host or address', async () => {
      const closed = createServer();
      await listen(closed);
      const port = portOf(closed);
      closed.close();
      const target = await resolveTarget(
        `http://receiver.invalid:${port}/hook`,
        false,
        async () => ['127.0.0.1'],
      );
      const error = await post(target, {}, '{}').catch((e: unknown) => e);
      expect(error).toEqual(new DeliveryError('Could not connect'));
    });

    describe('over TLS', () => {
      let dir: string;
      let secure: HttpsServer;
      const defaults = tls.getCACertificates('default');

      beforeAll(async () => {
        // A certificate for hooks.example.test only, trusted for this file.
        dir = mkdtempSync(join(tmpdir(), 'zill-tls-'));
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
            '-days',
            '1',
            '-subj',
            '/CN=hooks.example.test',
            '-addext',
            'subjectAltName=DNS:hooks.example.test',
            '-keyout',
            join(dir, 'key.pem'),
            '-out',
            join(dir, 'cert.pem'),
          ],
          { stdio: 'ignore' },
        );
        const cert = readFileSync(join(dir, 'cert.pem'), 'utf8');
        tls.setDefaultCACertificates([...defaults, cert]);
        secure = createHttpsServer(
          { key: readFileSync(join(dir, 'key.pem')), cert },
          (_req, res) => res.writeHead(204).end(),
        );
        await new Promise<void>((resolve) =>
          secure.listen(0, '127.0.0.1', resolve),
        );
      });
      afterAll(() => {
        secure.close();
        tls.setDefaultCACertificates(defaults);
        rmSync(dir, { recursive: true, force: true });
      });

      it('verifies the certificate against the host name, not the address connected to', async () => {
        const port = portOf(secure);
        const to = (host: string) =>
          resolveTarget(`https://${host}:${port}/hook`, false, async () => [
            '127.0.0.1',
          ]);
        expect(await post(await to('hooks.example.test'), {}, '{}')).toBe(204);
        await expect(
          post(await to('other.example.test'), {}, '{}'),
        ).rejects.toThrow(new DeliveryError('Certificate not trusted'));
      });
    });
  });

  it('hints at a URL with its scheme, host and last 4 characters', () => {
    expect(
      urlHint('https://hooks.slack.com/services/T0000/B0000/XXXXXXXXx9Qa'),
    ).toBe('https://hooks.slack.com/…/x9Qa');
    expect(urlHint('https://chat.example.com:8443/hooks/abcdef?t=wxyz')).toBe(
      'https://chat.example.com:8443/…/wxyz',
    );
    // Never the user name or password.
    expect(urlHint('https://bob:hunter2@example.com/a/long/path')).toBe(
      'https://example.com/…/path',
    );
    expect(urlHint('http://127.0.0.1:9999/hook')).toBe(
      'http://127.0.0.1:9999/hook',
    );
    expect(urlHint('https://example.com')).toBe('https://example.com');
    expect(urlHint('not-a-url/x9Qa')).toBe('…x9Qa');
  });
});
