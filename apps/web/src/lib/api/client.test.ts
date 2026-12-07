// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import { serverApi } from "./client";

afterEach(() => vi.unstubAllGlobals());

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
