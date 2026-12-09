import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { TeamOverview } from "./team-overview";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The feed loads and follows activity itself (activity-feed.test.tsx).
vi.mock("@/components/live/activity-feed", () => ({
  ActivityFeed: ({ title }: { title: string }) => <section aria-label={title} />,
}));

afterEach(cleanup);

type Overview = components["schemas"]["OverviewDto"];

const now = Date.parse("2026-12-09T12:00:00Z");
const minutesAgo = (n: number) => new Date(now - n * 60_000).toISOString();
const GB = 1024 ** 3;

const none: Overview = {
  attention: [],
  attentionTotal: 0,
  production: [],
  productionTotal: 0,
  servers: [],
  serversTotal: 0,
  serversByStatus: { new: 0, bootstrapping: 0, ready: 0, unreachable: 0, failed: 0 },
  counts: { projects: 0, instances: 0 },
};

const server = {
  id: "s1",
  name: "hetzner-1",
  status: "ready" as const,
  readingAt: minutesAgo(1),
  load1: 0.42,
  memoryUsed: 3 * GB,
  memoryTotal: 8 * GB,
  diskUsed: 40 * GB,
  diskTotal: 80 * GB,
};

const full: Overview = {
  ...none,
  attention: [
    {
      kind: "build.failed",
      message: "Build of main on acme-addons failed",
      since: minutesAgo(2),
      link: "/teams/t1/projects/p1/builds/b1",
      projectId: "p1",
      branch: "main",
      instanceId: "abcd1234",
      serverId: "s1",
    },
    {
      kind: "alert.disk",
      message: "Server hetzner-1 is using over 90 % of its disk",
      since: minutesAgo(60),
      link: "/teams/t1/servers/s1",
      projectId: null,
      branch: null,
      instanceId: null,
      serverId: "s1",
    },
  ],
  attentionTotal: 2,
  production: [
    {
      id: "abcd1234",
      hostname: "main-acme.example.com",
      url: "https://main-acme.example.com",
      status: "running",
      serverId: "s1",
      memoryUsed: 1.2 * GB,
      memoryLimit: 2 * GB,
      lastBackupAt: minutesAgo(180),
      projectId: "p1",
      projectName: "acme-addons",
      branch: "main",
    },
    {
      id: "efgh5678",
      hostname: "prod-books.example.com",
      url: "https://prod-books.example.com",
      status: "running",
      serverId: "s1",
      memoryUsed: null,
      memoryLimit: 2 * GB,
      lastBackupAt: null,
      projectId: "p2",
      projectName: "books",
      branch: "prod",
    },
  ],
  productionTotal: 2,
  servers: [
    server,
    {
      ...server,
      id: "s2",
      name: "old-box",
      status: "unreachable",
      readingAt: null,
      load1: null,
      memoryUsed: null,
      memoryTotal: null,
      diskUsed: null,
      diskTotal: null,
    },
  ],
  serversTotal: 2,
  serversByStatus: { new: 0, bootstrapping: 0, ready: 1, unreachable: 1, failed: 0 },
  counts: { projects: 2, instances: 3 },
};

function show(overview: Overview, can = true) {
  render(<TeamOverview teamId="t1" overview={overview} now={now} canAddServers={can} canAddProjects={can} />);
}

const section = (name: string) => screen.getByRole("region", { name });
const rowsOf = (name: string) => within(section(name)).getAllByRole("row").slice(1); // after the header row
const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);

test("an empty team gets one card: add a server, then a project", () => {
  show(none);

  const card = section("Get started");
  const links = within(card).getAllByRole("link");
  expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Add server", "/teams/t1/servers/new"],
    ["New project", "/teams/t1/projects/new"],
  ]);
  expect(screen.queryByRole("region", { name: "Needs attention" })).toBeNull();
  expect(screen.queryByRole("table")).toBeNull();
});

test("a developer's empty team says who adds them, without links", () => {
  show(none, false);

  expect(within(section("Get started")).queryAllByRole("link")).toHaveLength(0);
  expect(screen.getByText("An owner or an admin of the team adds them.")).toBeDefined();
});

test("nothing needs attention: said in words, in green", () => {
  show({ ...full, attention: [], attentionTotal: 0 });

  const empty = within(section("Needs attention")).getByText("Nothing needs attention");
  expect(empty.className).toContain("text-status-good-text");
  expect(within(section("Needs attention")).queryByRole("table")).toBeNull();
});

test("what needs attention, newest first, each linking to its build or server", () => {
  show(full);

  const heading = within(section("Needs attention")).getByRole("heading", { name: "Needs attention" });
  expect(heading.parentElement?.textContent).toBe("Needs attention2");
  const rows = rowsOf("Needs attention");
  expect(rows.map(cells)).toEqual([
    ["Build failed", "Build of main on acme-addons failed", "2 min ago"],
    ["Disk over 90 %", "Server hetzner-1 is using over 90 % of its disk", "1 h ago"],
  ]);
  expect(within(rows[0]).getByRole("link").getAttribute("href")).toBe("/teams/t1/projects/p1/builds/b1");
  expect(within(rows[1]).getByRole("link").getAttribute("href")).toBe("/teams/t1/servers/s1");
  // A short list shows no View all.
  expect(screen.queryByRole("link", { name: /View/ })).toBeNull();
});

test("production, servers and recent activity, with their readings", () => {
  show(full);

  expect(rowsOf("Production").map(cells)).toEqual([
    ["acme-addons", "main", "Running", "1.2 GB of 2 GB", "3 h ago"],
    ["books", "prod", "Running", "–", "Never"],
  ]);
  const never = within(section("Production")).getByText("Never");
  expect(never.className).toContain("text-status-warning-text");
  expect(within(rowsOf("Production")[0]).getByRole("link").getAttribute("href")).toBe(
    "/teams/t1/projects/p1/instances/abcd1234",
  );

  expect(within(section("Servers")).getByText("1 ready, 1 unreachable")).toBeDefined();
  expect(rowsOf("Servers").map(cells)).toEqual([
    ["hetzner-1", "Ready", "0.42", "3 GB of 8 GB", "40 GB of 80 GB"],
    ["old-box", "Unreachable", "–", "–", "–"],
  ]);

  expect(section("Recent activity")).toBeDefined();
});

test("totals above 25 link to the full lists", () => {
  show({ ...full, attentionTotal: 30, productionTotal: 26, serversTotal: 40 });

  const links = ["View all in the team's activity", "View every project", "View every server"].map((name) =>
    screen.getByRole("link", { name }).getAttribute("href"),
  );
  expect(links).toEqual(["/teams/t1/activity", "/teams/t1/projects", "/teams/t1/servers"]);
});
