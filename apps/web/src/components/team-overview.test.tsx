import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { emitLiveEvent } from "@/components/live/use-live-events";
import type { components } from "@/lib/api/schema";
import { NeedsAttention, OverviewStats, ProductionInstances, RecentActivity, TeamOverview } from "./team-overview";
import { onServer } from "@/lib/supports.fixture";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

// jsdom measures nothing; the charts only need these to exist.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

type Overview = components["schemas"]["OverviewDto"];
type Tiles = components["schemas"]["OverviewTilesDto"];
type Instance = components["schemas"]["InstanceDto"];

const now = Date.parse("2026-12-10T12:00:00Z");
const minutesAgo = (n: number) => new Date(now - n * 60_000).toISOString();
const MB = 1024 ** 2;
const GB = 1024 ** 3;

const instance = (fields: Partial<Instance> = {}): Instance => ({
  id: "abcd1234",
  name: "acme",
  status: "running",
  production: true,
  edition: "community",
  serverId: "s1",
  serverName: "web-1",
  odooVersion: "17.0",
  domain: null,
  hostname: "acme.zill.test",
  url: "http://acme.zill.test",
  memoryUsed: 512 * MB,
  memoryLimit: 2 * GB,
  cpuPercent: 3.5,
  lastBackup: { at: minutesAgo(90), storage: "Backups" },
  firstRepository: null,
  supports: onServer,
  metricsAvailable: true,
  createdAt: minutesAgo(6000),
  ...fields,
});

const tiles: Tiles = {
  instances: { running: 3, total: 4, failed: 0 },
  servers: { ready: 2, total: 2, unreachable: 0 },
  backups: { backedUp: 1, total: 1, overdue: 0 },
  alerts: { open: 0, raised: 1 },
  updates: { total: 12, failed: 0 },
};

const overview: Overview = {
  tiles,
  serverSeries: [
    {
      id: "s1",
      name: "web-1",
      points: [{ t: minutesAgo(0), cpu: 12.5, memory: 40 }],
    },
  ],
  updatesPerDay: Array.from({ length: 14 }, (_, n) => ({
    day: `2026-11-${String(27 + n).padStart(2, "0")}`,
    succeeded: n === 13 ? 2 : 0,
    failed: 0,
  })),
  attention: [],
  attentionTotal: 0,
  activity: [
    {
      id: "7",
      kind: "update.succeeded",
      message: "Update of acme succeeded",
      link: "/teams/t1/instances/abcd1234/updates/u1",
      instanceId: "abcd1234",
      relatedInstanceId: null,
      serverId: "s1",
      actor: null,
      createdAt: minutesAgo(3),
    },
  ],
  production: [instance()],
  productionTotal: 1,
};

const ok = (data: Overview) => ({ data, response: { ok: true, status: 200 } });

function renderOverview(role: "owner" | "developer" = "owner") {
  return render(
    <TeamOverview teamId="t1" canAddServers={role === "owner"} canAddInstances={role === "owner"} />,
  );
}

test("every part loads inside its own panel, then the dashboard: the stat strip, charts, attention beside activity, production cards", async () => {
  let answer: (value: unknown) => void = () => {};
  get.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  renderOverview();
  // The first request goes out after the effect.
  await vi.waitFor(() =>
    expect(get).toHaveBeenCalledWith("/teams/{teamId}/overview", { params: { path: { teamId: "t1" } } }),
  );
  // The page header's title; the team's name is in the sidebar.
  expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeDefined();
  const glance = screen.getByRole("region", { name: "At a glance" });
  expect(glance.hasAttribute("data-stat-strip")).toBe(true);
  expect(glance.querySelectorAll('[data-stat][aria-busy="true"]')).toHaveLength(5);
  for (const name of ["Servers, last 24 hours", "Updates, last 14 days", "Needs attention", "Recent activity"])
    expect(screen.getByRole("region", { name }).getAttribute("aria-busy")).toBe("true");
  const production = screen.getByRole("region", { name: "Production instances" });
  expect(within(production).getByRole("status").textContent).toBe("Loading…");

  await act(async () => answer(ok(overview)));
  // The header has its title and description, and no line of counts: the stat strip shows them.
  expect((document.querySelector("[data-page-header]") as HTMLElement).textContent).toBe(
    "OverviewWhat is running, updating or needs attention in this team.",
  );
  expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(0);
  expect(within(glance).getByRole("link", { name: "Instances 3 of 4 running" })).toBeDefined();
  expect(within(screen.getByRole("region", { name: "Servers, last 24 hours" })).getAllByRole("figure")).toHaveLength(2);
  expect(screen.getByRole("region", { name: "Updates, last 14 days" }).textContent).toContain("Succeeded");
  expect(screen.getByRole("region", { name: "Needs attention" }).textContent).toContain("Nothing needs attention");
  expect(within(screen.getByRole("region", { name: "Recent activity" })).getByRole("link", { name: "Update of acme succeeded" }))
    .toBeDefined();
  // Needs attention and Recent activity: equal halves, each as tall as its rows.
  const attention = screen.getByRole("region", { name: "Needs attention" });
  const row = attention.parentElement!;
  expect(row).toBe(screen.getByRole("region", { name: "Recent activity" }).parentElement);
  expect(row.className).toEqual(expect.stringContaining("lg:grid-cols-2"));
  expect(row.className).toEqual(expect.stringContaining("items-start"));
  expect(attention.className).not.toContain("col-span");
  expect(within(production).getByRole("article", { name: "acme" })).toBeDefined();
});

test("the stat strip: five numbers, links where the spec says, and a note line red or amber only when bad", () => {
  const { unmount } = render(<OverviewStats base="/teams/t1" tiles={tiles} />);
  const glance = screen.getByRole("region", { name: "At a glance" });
  // The label first, then the value, then the note.
  const statTexts = Array.from(glance.querySelectorAll("[data-stat]"), (stat) => stat.textContent);
  expect(statTexts).toEqual([
    "Instances3of 4 running",
    "Servers2of 2 ready",
    "Backups1of 1 production",
    "Alerts01 raised in 24 hours",
    "Updates12in 7 days, none failed",
  ]);
  const links = within(glance).getAllByRole("link").map((link) => link.getAttribute("href"));
  expect(links).toEqual(["/teams/t1/instances", "/teams/t1/servers", "/teams/t1/activity?kind=alert"]);
  expect(glance.querySelectorAll("[data-bad]")).toHaveLength(0);
  unmount();

  render(
    <OverviewStats
      base="/teams/t1"
      tiles={{
        instances: { running: 2, total: 4, failed: 2 },
        servers: { ready: 1, total: 2, unreachable: 1 },
        backups: { backedUp: 0, total: 2, overdue: 2 },
        alerts: { open: 3, raised: 3 },
        updates: { total: 5, failed: 1 },
      }}
    />,
  );
  const bad = Array.from(document.querySelectorAll("[data-bad]"), (part) => [part.textContent, part.getAttribute("data-bad")]);
  expect(bad).toEqual([
    ["2 failed", "critical"],
    ["1 unreachable", "critical"],
    ["2 overdue", "warning"],
    ["1 failed", "critical"],
  ]);
  expect(screen.getByText("2 failed").className).toContain("text-status-critical-text");
  expect(screen.getByText("2 overdue").className).toContain("text-status-warning-text");
  // The rest of the line, and the stat, stay as they are.
  expect(screen.getByText("of 4 running").className).not.toMatch(/status-/);
  for (const stat of document.querySelectorAll("[data-stat]")) expect(stat.className).not.toMatch(/status-/);
});

test("what needs attention: kind pill, details linking where to act, since; nothing, in words and green", () => {
  const { unmount } = render(
    <NeedsAttention
      base="/teams/t1"
      now={now}
      total={2}
      items={[
        {
          kind: "alert.unreachable",
          details: "Server db-1 does not answer",
          since: minutesAgo(4),
          link: "/teams/t1/servers/s2",
          instanceId: null,
          serverId: "s2",
        },
        {
          kind: "update.failed",
          details: "Update of acme failed",
          since: minutesAgo(180),
          link: "/teams/t1/instances/abcd1234/updates/u9",
          instanceId: "abcd1234",
          serverId: "s1",
        },
      ]}
    />,
  );
  const panel = screen.getByRole("region", { name: "Needs attention" });
  expect(panel.textContent).toContain("Needs attention2");
  const rows = within(within(panel).getByRole("list", { name: "What needs attention" })).getAllByRole("listitem");
  for (const row of rows) expect(row.className).toContain("min-h-11"); // 44px rows
  expect(rows.map((row) => row.textContent)).toEqual([
    "UnreachableServer db-1 does not answer4 min ago",
    "Update failedUpdate of acme failed3 h ago",
  ]);
  expect(within(rows[1]).getByRole("link", { name: "Update of acme failed" }).getAttribute("href")).toBe(
    "/teams/t1/instances/abcd1234/updates/u9",
  );
  expect(within(panel).queryByRole("link", { name: /View all/ })).toBeNull();
  unmount();

  const { unmount: again } = render(<NeedsAttention base="/teams/t1" now={now} total={0} items={[]} />);
  const calm = screen.getByText("Nothing needs attention");
  // Green icon, Ink words, as a good status's glyph and word (the owner, 2026-12-14).
  expect(calm.className).toContain("text-foreground");
  expect(calm.className).not.toContain("text-status-good-text");
  expect(calm.querySelector("svg")!.getAttribute("class")).toContain("text-status-good");
  // One 44px row, not a tall empty panel.
  expect(calm.className).toContain("min-h-11");
  expect(calm.className).not.toContain("min-h-24");
  again();

  // Past the 25 the API lists: View all.
  render(<NeedsAttention base="/teams/t1" now={now} total={30} items={[]} />);
  expect(screen.getByRole("link", { name: "View all in the team's activity" }).getAttribute("href")).toBe(
    "/teams/t1/activity",
  );
});

test("recent activity: the last events, and View all, which opens Activity", () => {
  render(<RecentActivity base="/teams/t1" rows={overview.activity} />);
  const panel = screen.getByRole("region", { name: "Recent activity" });
  expect(within(panel).getByRole("link", { name: "View all activity" }).getAttribute("href")).toBe("/teams/t1/activity");
  expect(within(panel).getAllByRole("listitem")).toHaveLength(1);
  cleanup();

  render(<RecentActivity base="/teams/t1" rows={[]} />);
  expect(screen.getByRole("region", { name: "Recent activity" }).textContent).toContain("No activity yet.");
});

test("production instances: T-069's cards, with memory; none links owners to New instance", () => {
  render(<ProductionInstances teamId="t1" instances={[instance()]} total={1} now={now} canAddInstances />);
  const section = screen.getByRole("region", { name: "Production instances" });
  expect(section.textContent).toContain("Production instances1");
  const card = within(section).getByRole("article", { name: "acme" });
  expect(card.textContent).toContain("25 %"); // 512 MB of 2 GB
  cleanup();

  render(<ProductionInstances teamId="t1" instances={[]} total={0} now={now} canAddInstances />);
  const empty = screen.getByRole("region", { name: "Production instances" });
  expect(empty.textContent).toContain("No production instances yet.");
  expect(within(empty).getByRole("link", { name: "New instance" }).getAttribute("href")).toBe("/teams/t1/instances/new");
  cleanup();

  render(<ProductionInstances teamId="t1" instances={[]} total={0} now={now} canAddInstances={false} />);
  expect(screen.queryByRole("link", { name: "New instance" })).toBeNull();
});

test("an empty team gets one panel: add a server, then an instance; a developer's says who adds them", async () => {
  const none: Overview = {
    ...overview,
    tiles: {
      instances: { running: 0, total: 0, failed: 0 },
      servers: { ready: 0, total: 0, unreachable: 0 },
      backups: { backedUp: 0, total: 0, overdue: 0 },
      alerts: { open: 0, raised: 0 },
      updates: { total: 0, failed: 0 },
    },
    serverSeries: [],
    activity: [],
    production: [],
    productionTotal: 0,
  };
  get.mockResolvedValue(ok(none));
  renderOverview();
  const card = await screen.findByRole("region", { name: "Get started" });
  expect(within(card).getByRole("link", { name: "Add server" }).getAttribute("href")).toBe("/teams/t1/servers/new");
  expect(within(card).getByRole("link", { name: "New instance" }).getAttribute("href")).toBe("/teams/t1/instances/new");
  expect(screen.queryByRole("region", { name: "At a glance" })).toBeNull();
  cleanup();

  renderOverview("developer");
  const theirs = await screen.findByRole("region", { name: "Get started" });
  expect(within(theirs).queryAllByRole("link")).toHaveLength(0);
  expect(theirs.textContent).toContain("An owner or an admin of the team adds them.");
});

test("live events refresh it at most once every 5 seconds, members' changes not at all, and readings every minute", async () => {
  vi.useFakeTimers();
  get.mockResolvedValue(ok(overview));
  renderOverview();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(get).toHaveBeenCalledTimes(1);

  await act(() => vi.advanceTimersByTimeAsync(1_000));
  act(() => emitLiveEvent({ type: "activity", activity: overview.activity[0] }));
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  act(() => emitLiveEvent({ type: "changed", kind: "instance", id: "abcd1234" }));
  expect(get).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(3_000)); // 5 s after the first request
  expect(get).toHaveBeenCalledTimes(2);

  act(() => emitLiveEvent({ type: "changed", kind: "member", id: "u2" }));
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(get).toHaveBeenCalledTimes(2);

  // Long after the last one: at once.
  act(() => emitLiveEvent({ type: "reset" }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(get).toHaveBeenCalledTimes(3);

  // Readings arrive without events: every minute.
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(get).toHaveBeenCalledTimes(4);
});
