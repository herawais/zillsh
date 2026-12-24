// @vitest-environment node
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import { GET, POST } from "./route";

// A real HTTP server stands in for the API and records what reaches it.
let received: { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };
const api = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    received = { method: req.method, url: req.url, headers: req.headers, body };
    res.writeHead(201, [
      ["Content-Type", "application/json"],
      ["Set-Cookie", "zill_session=new; Path=/; HttpOnly"],
      ["Set-Cookie", "other=1; Path=/"],
    ]);
    res.end('{"ok":true}');
  });
});
let apiHost: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  apiHost = `127.0.0.1:${(api.address() as AddressInfo).port}`;
  process.env.ZILL_API_URL = `http://${apiHost}`;
});
afterAll(() => api.close());

test("forwards Content-Type and Cookie, and passes every Set-Cookie back", async () => {
  const response = await POST(
    new Request("http://dashboard.test/api/auth/login?next=%2F", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: "zill_session=old",
        "Sec-Fetch-Site": "same-site",
      },
      body: '{"email":"admin@example.com"}',
    }),
  );

  expect(received.method).toBe("POST");
  expect(received.url).toBe("/auth/login?next=%2F");
  expect(received.headers["content-type"]).toBe("application/json");
  expect(received.headers.cookie).toBe("zill_session=old");
  // The browser's word for where a request comes from: the API decides on it.
  expect(received.headers["sec-fetch-site"]).toBe("same-site");
  expect(received.headers.host).toBe(apiHost);
  expect(received.body).toBe('{"email":"admin@example.com"}');

  expect(response.status).toBe(201);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(response.headers.getSetCookie()).toEqual([
    "zill_session=new; Path=/; HttpOnly",
    "other=1; Path=/",
  ]);
  expect(await response.json()).toEqual({ ok: true });
});

test("tells the API which host the browser asked for, whatever a client says", async () => {
  await POST(
    new Request("http://dashboard.test:8443/api/auth/logout", {
      method: "POST",
      headers: { Host: "dashboard.test:8443", "X-Forwarded-Host": "other.test" },
    }),
  );

  expect(received.headers["x-forwarded-host"]).toBe("dashboard.test:8443");
  expect(received.headers.host).toBe(apiHost);
});

test("closes the API's stream when the browser goes away", async () => {
  // An event stream that never ends on its own, like a shell's output.
  let closed!: () => void;
  const streamClosed = new Promise<void>((resolve) => (closed = resolve));
  const stream = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("event: output\ndata: {}\n\n");
    res.on("close", closed);
  });
  await new Promise<void>((resolve) => stream.listen(0, "127.0.0.1", resolve));
  process.env.ZILL_API_URL = `http://127.0.0.1:${(stream.address() as AddressInfo).port}`;

  const browser = new AbortController();
  const response = await GET(
    new Request("http://dashboard.test/api/stream", { signal: browser.signal }),
  );
  process.env.ZILL_API_URL = `http://${apiHost}`;
  const reader = response.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("event: output");

  browser.abort();
  await streamClosed;
  stream.close();
});

test("answers 502 when the API cannot be reached", async () => {
  process.env.ZILL_API_URL = "http://127.0.0.1:1";
  const response = await GET(new Request("http://dashboard.test/api/health"));
  process.env.ZILL_API_URL = `http://${apiHost}`;

  expect(response.status).toBe(502);
});
