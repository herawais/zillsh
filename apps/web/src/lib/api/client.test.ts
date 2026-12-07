// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import { inTeam, serverApi } from "./client";

afterEach(() => vi.unstubAllGlobals());

test("inTeam fills the team into the path, next to the other parameters", async () => {
  process.env.ZILL_API_URL = "http://api:3000";
  const fetch = vi.fn<(request: Request) => Promise<Response>>(
    async () => new Response(null, { status: 204 }),
  );
  vi.stubGlobal("fetch", fetch);

  await serverApi("").PATCH(
    "/teams/{teamId}/members/{userId}",
    inTeam("t1", { params: { path: { userId: "u1" } }, body: { role: "admin" } }),
  );
  await serverApi("").GET("/teams/{teamId}/members", inTeam("t1"));

  expect(fetch.mock.calls.map(([request]) => request.url)).toEqual([
    "http://api:3000/teams/t1/members/u1",
    "http://api:3000/teams/t1/members",
  ]);
});

test("serverApi calls the API directly with the visitor's cookies", async () => {
  process.env.ZILL_API_URL = "http://api:3000";
  const fetch = vi.fn<(request: Request) => Promise<Response>>(async () =>
    Response.json({ status: "ok" }),
  );
  vi.stubGlobal("fetch", fetch);

  const { data } = await serverApi("zill_session=abc").GET("/health");

  const request = fetch.mock.calls[0][0];
  expect(request.url).toBe("http://api:3000/health");
  expect(request.headers.get("cookie")).toBe("zill_session=abc");
  expect(data).toEqual({ status: "ok" });
});
