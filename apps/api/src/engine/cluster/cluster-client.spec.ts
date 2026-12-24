import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { ClusterConfig } from '../../config/config.js';
import { ClusterClient, type ClusterError } from './cluster-client.js';
import { InstancePods } from './instance-pods.js';
import { podLines } from './pod-log.js';

// A stand-in for Kubernetes that fails in ways the real one rarely does.
// cluster-tools.spec.ts has the real one.
describe("Kubernetes's answers that come as a stream", () => {
  const folder = mkdtempSync(join(tmpdir(), 'zill-kube-'));
  let server: Server;
  let client: ClusterClient;
  const urls: string[] = [];
  const uncaught: unknown[] = [];
  const note = (error: unknown) => uncaught.push(error);

  beforeAll(async () => {
    process.on('uncaughtException', note);
    server = createServer((req, res) => {
      urls.push(req.url!);
      if (req.url!.includes('/pods?')) {
        res.setHeader('Content-Type', 'application/json');
        const pod = (name: string, more: object = {}) => ({
          metadata: { name, ...more },
          status: {
            containerStatuses: [{ name: 'odoo', state: { running: {} } }],
          },
        });
        const leaving = { deletionTimestamp: '2026-12-24T10:00:00Z' };
        res.end(
          JSON.stringify({
            kind: 'PodList',
            apiVersion: 'v1',
            items: [
              pod('breaks', req.url!.includes('leaving') ? leaving : {}),
              pod('works'),
            ],
          }),
        );
      } else if (req.url === '/api/v1') {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            resources: [{ name: 'pods', kind: 'Pod', namespaced: true }],
          }),
        );
      } else if (req.url!.includes('/missing/')) {
        res.statusCode = 404;
        res.end(JSON.stringify({ message: 'pods "missing" not found' }));
      } else if (req.url!.includes('/works/')) {
        res.end('2026-12-24T10:00:01Z fine\n');
      } else if (req.url!.includes('/breaks/')) {
        res.statusCode = 500;
        res.end(JSON.stringify({ message: 'its node does not answer' }));
      } else if (req.url!.includes('/stops/')) {
        res.write('2026-12-24T10:00:00Z first\n');
        setTimeout(() => res.destroy(), 50);
      } else {
        res.write('2026-12-24T10:00:00Z first\n'); // and never ends
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    const kubeconfig = join(folder, 'config');
    writeFileSync(
      kubeconfig,
      JSON.stringify({
        'current-context': 'c',
        contexts: [{ name: 'c', context: { cluster: 'c', user: 'u' } }],
        clusters: [
          {
            name: 'c',
            cluster: {
              server: `http://127.0.0.1:${port}`,
              'insecure-skip-tls-verify': true,
            },
          },
        ],
        users: [{ name: 'u', user: { token: 'the-token' } }],
      }),
    );
    client = new ClusterClient({
      namespace: 'ns',
      kubeconfig,
      postgres: 'postgres',
    } as ClusterConfig);
  });

  afterAll(() => {
    process.off('uncaughtException', note);
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true });
  });

  const read = async (pod: string, signal = AbortSignal.timeout(5000)) => {
    const stream = await client
      .connect()
      .logStream(pod, { container: 'odoo', lines: 7 }, signal);
    const lines: string[] = [];
    for await (const { text } of podLines(stream)) lines.push(text);
    return lines;
  };

  it("say why in Kubernetes's own words, without the token", async () => {
    const error = await read('missing').catch((e: ClusterError) => e);
    expect(error).toMatchObject({
      message: 'pods "missing" not found',
      code: 404,
    });
    expect(JSON.stringify(error)).not.toContain('the-token');
    expect(urls.at(-1)).toBe(
      '/api/v1/namespaces/ns/pods/missing/log?container=odoo&timestamps=true&previous=false&tailLines=7',
    );
  });

  it('that stop, or are given up, are errors of the reader alone', async () => {
    await expect(read('stops')).rejects.toThrow();
    await expect(read('hangs', AbortSignal.timeout(200))).rejects.toThrow();
    const stop = new AbortController();
    const stream = await client
      .connect()
      .logStream('hangs', { container: 'odoo' }, stop.signal);
    // Nobody reads it, as when another pod's log ended a download.
    stop.abort();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stream.destroyed).toBe(true);
    expect(uncaught).toEqual([]);
  });

  it("a pod's log that can't be read is an error, not a gap", async () => {
    const pods = new InstancePods(client);
    await expect(pods.log('k3x9m2pa', { lines: 10 })).rejects.toThrow(
      'its node does not answer',
    );
    const out = new Writable({ write: (_c, _e, done) => done() });
    await expect(
      pods.download('k3x9m2pa', 60, out, { maxBytes: 100 }),
    ).rejects.toThrow('its node does not answer');
    // But not that of a pod on its way out, whose node may be gone.
    expect(await pods.log('leaving1', { lines: 10 })).toEqual({
      lines: ['2026-12-24T10:00:01+00:00 works odoo[1]: fine'],
      cursor: null,
      pods: ['breaks', 'works'],
    });
  });

  it('a download stops before the line that passes its limit', async () => {
    const pods = new InstancePods(client);
    const download = async (maxBytes: number) => {
      let text = '';
      const out = new Writable({
        write(chunk: Buffer, _encoding, done) {
          text += chunk.toString();
          done();
        },
      });
      return {
        ...(await pods.download('leaving1', 60, out, { maxBytes })),
        text,
      };
    };
    const line = '2026-12-24T10:00:01+00:00 works odoo[1]: fine\n';
    expect(await download(line.length)).toEqual({ cut: false, text: line });
    expect(await download(line.length - 1)).toEqual({ cut: true, text: '' });
  });
});
