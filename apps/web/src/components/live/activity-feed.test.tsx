import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { ActivityFeed } from "./activity-feed";
import { emitLiveEvent } from "./use-live-events";

type Activity = components["schemas"]["ActivityDto"];

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const activity = (fields: Partial<Activity>): Activity => ({
  id: "1",
  kind: "build.succeeded",
  message: "Build of main on Shop succeeded",
  link: "/teams/t1/projects/p1/builds/b1",
  projectId: "p1",
  branch: "main",
  instanceId: "k3x9m2pa",
  relatedInstanceId: null,
  serverId: "s1",
  actor: { id: "u1", name: "Mia" },
  createdAt: new Date().toISOString(),
  ...fields,
});

test("lists the latest activity, refetches when activity arrives, and links to all of it", async () => {
  const queued = activity({ id: "41", kind: "build.queued", message: "Build of main on Shop queued" });
  get.mockResolvedValue({ data: [queued] });
  render(<ActivityFeed teamId="t1" projectId="p1" />);

  const feed = screen.getByRole("region", { name: "Activity" });
  expect(await screen.findByText("Build of main on Shop queued")).toBeDefined();
  expect(feed.textContent).toMatch(/Mia, .*(now|minute)/);
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/activity", {
    params: { path: { teamId: "t1" }, query: { projectId: "p1", instanceId: undefined, limit: 10 } },
  });
  // "View all" opens the team's Activity, filtered to this project.
  expect(screen.getByRole("link", { name: "View all activity" }).getAttribute("href")).toBe(
    "/teams/t1/activity?projectId=p1",
  );

  // A change that isn't history needs no new list; new activity does.
  act(() => emitLiveEvent({ type: "changed", kind: "build", id: "b1", projectId: "p1" }));
  get.mockResolvedValue({ data: [activity({ id: "42" }), queued] });
  act(() => emitLiveEvent({ type: "activity", activity: activity({ id: "42" }) }));
  const link = await screen.findByRole("link", { name: "Build of main on Shop succeeded" });
  expect(link.getAttribute("href")).toBe("/teams/t1/projects/p1/builds/b1");
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

test("says so when it cannot be loaded, and when there is no activity yet", async () => {
  get.mockResolvedValueOnce({ error: { statusCode: 503 } });
  render(<ActivityFeed teamId="t1" instanceId="k3x9m2pa" />);
  expect(await screen.findByText("Activity could not be loaded.")).toBeDefined();
  expect(screen.getByRole("link", { name: "View all activity" }).getAttribute("href")).toBe(
    "/teams/t1/activity?instanceId=k3x9m2pa",
  );

  // After a reconnect it tries again.
  get.mockResolvedValueOnce({ data: [] });
  act(() => emitLiveEvent({ type: "reset" }));
  expect(await screen.findByText("No activity yet.")).toBeDefined();
});
