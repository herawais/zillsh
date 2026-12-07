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
      headers: { "Content-Type": "application/json", Cookie: "zill_session=old" },
      body: '{"email":"admin@example.com"}',
    }),
  );

  expect(received.method).toBe("POST");
  expect(received.url).toBe("/auth/login?next=%2F");
  expect(received.headers["content-type"]).toBe("application/json");
  expect(received.headers.cookie).toBe("zill_session=old");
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

test("answers 502 when the API cannot be reached", async () => {
  process.env.ZILL_API_URL = "http://127.0.0.1:1";
  const response = await GET(new Request("http://dashboard.test/api/health"));
  process.env.ZILL_API_URL = `http://${apiHost}`;

  expect(response.status).toBe(502);
});
