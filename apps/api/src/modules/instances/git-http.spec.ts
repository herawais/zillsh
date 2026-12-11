import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { listHttpBranches } from './git-http.js';
import { LISTING_PROBLEMS } from './git-refs.js';

// A local smart HTTP responder stands in for a git host. The API only takes
// https:// repository URLs, and would not trust a test certificate, so these
// tests call the listing directly with http://, which development allows,
// like webhook delivery (monitoring/targets.ts).

const pkt = (line: string) =>
  `${(Buffer.byteLength(line) + 4).toString(16).padStart(4, '0')}${line}`;
const ADVERTISEMENT =
  pkt('# service=git-upload-pack\n') +
  '0000' +
  pkt(`${'a'.repeat(40)} HEAD\0side-band-64k symref=HEAD:refs/heads/main\n`) +
  pkt(`${'b'.repeat(40)} refs/heads/17.0\n`) +
  pkt(`${'a'.repeat(40)} refs/heads/main\n`) +
  pkt(`${'c'.repeat(40)} refs/tags/v1\n`) +
  '0000';
const GIT_TYPE = 'application/x-git-upload-pack-advertisement';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

describe('listing branches over smart HTTP', () => {
  let server: Server;
  let base: string;
  let handler: Handler;
  const seen: IncomingMessage[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push(req);
      handler(req, res);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  beforeEach(() => {
    seen.length = 0;
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': GIT_TYPE });
      res.end(ADVERTISEMENT);
    };
  });

  const list = (
    path = '/acme/addons.git',
    production = false,
    timeout?: number,
  ) => listHttpBranches(`${base}${path}`, production, timeout);

  it('reads the branches and the default from <url>/info/refs, as a git client', async () => {
    await expect(list()).resolves.toEqual({
      branches: ['17.0', 'main'],
      defaultBranch: 'main',
      truncated: false,
    });
    expect(seen[0].url).toBe(
      '/acme/addons.git/info/refs?service=git-upload-pack',
    );
    expect(seen[0].headers['user-agent']).toMatch(/^git\//);
    await list('/acme/addons/');
    expect(seen[1].url).toBe('/acme/addons/info/refs?service=git-upload-pack');
  });

  it('hangs up after the flush that ends the refs', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': GIT_TYPE });
      res.write(ADVERTISEMENT); // and never ends
    };
    await expect(list(undefined, false, 2000)).resolves.toMatchObject({
      defaultBranch: 'main',
    });
  });

  it('says what to do when the host answers with an error', async () => {
    for (const [status, problem] of [
      [404, 'not_found'],
      [410, 'not_found'],
      [401, 'private_https'],
      [403, 'private_https'],
      [500, 'unreachable'],
      [503, 'unreachable'],
    ] as const) {
      handler = (_req, res) => res.writeHead(status).end('nope');
      await expect(list()).rejects.toThrow(LISTING_PROBLEMS[problem]);
    }
  });

  it('finds no repository behind a web page, a dumb server or a broken reply', async () => {
    for (const [type, body] of [
      ['text/html', '<html></html>'],
      ['text/plain', ADVERTISEMENT],
      [GIT_TYPE, '<html></html>'],
      [GIT_TYPE, ADVERTISEMENT.slice(0, 80)],
    ]) {
      handler = (_req, res) => {
        res.writeHead(200, { 'Content-Type': type });
        res.end(body);
      };
      await expect(list()).rejects.toThrow(LISTING_PROBLEMS.not_found);
    }
  });

  it('follows redirects on the same origin, a few, and never to another host', async () => {
    handler = (req, res) => {
      if (req.url?.startsWith('/old/'))
        return res
          .writeHead(301, { Location: req.url.replace('/old/', '/new/') })
          .end();
      res.writeHead(200, { 'Content-Type': GIT_TYPE });
      res.end(ADVERTISEMENT);
    };
    await expect(list('/old/addons.git')).resolves.toMatchObject({
      defaultBranch: 'main',
    });
    expect(seen.map((r) => r.url)).toEqual([
      '/old/addons.git/info/refs?service=git-upload-pack',
      '/new/addons.git/info/refs?service=git-upload-pack',
    ]);

    seen.length = 0;
    handler = (_req, res) =>
      res
        .writeHead(302, { Location: 'http://localhost:1/acme/addons.git' })
        .end();
    await expect(list()).rejects.toThrow(LISTING_PROBLEMS.not_found);
    expect(seen).toHaveLength(1);

    seen.length = 0;
    handler = (req, res) => res.writeHead(307, { Location: req.url }).end();
    await expect(list()).rejects.toThrow(LISTING_PROBLEMS.not_found);
    expect(seen).toHaveLength(4);
  });

  it('gives up after the time allowed', async () => {
    handler = () => undefined; // never answers
    const started = Date.now();
    await expect(list(undefined, false, 300)).rejects.toThrow(
      LISTING_PROBLEMS.timeout,
    );
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('says so when nothing listens', async () => {
    await expect(
      listHttpBranches('http://127.0.0.1:1/acme/addons.git', false),
    ).rejects.toThrow(LISTING_PROBLEMS.unreachable);
  });

  it('in production, takes HTTPS only and refuses private addresses before connecting', async () => {
    await expect(list(undefined, true)).rejects.toThrow(
      LISTING_PROBLEMS.not_found,
    );
    for (const host of ['127.0.0.1', '10.0.0.8', '[::1]', '169.254.169.254'])
      await expect(
        listHttpBranches(`https://${host}/acme/addons.git`, true),
      ).rejects.toThrow(LISTING_PROBLEMS.private_address);
    expect(seen).toHaveLength(0);
  });
});
