import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { InstancesList } from "./instances-list";
import { onServer } from "@/lib/supports.fixture";

const route = vi.hoisted(() => ({ search: "", replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: route.replace, refresh: route.refresh, push: vi.fn() }),
  usePathname: () => "/teams/t1/instances",
  useSearchParams: () => new URLSearchParams(route.search),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  route.search = "";
});

const now = Date.parse("2026-12-10T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

const shop: components["schemas"]["InstanceDto"] = {
  id: "k3x9m2pa",
  name: "shop",
  status: "running",
  production: true,
  edition: "enterprise",
  serverId: "s1",
  serverName: "web-1",
  odooVersion: "17.0",
  domain: "shop.example.com",
  hostname: "shop.example.com",
  url: "https://shop.example.com",
  memoryUsed: 1_073_741_824,
  memoryLimit: 2_147_483_648,
  cpuPercent: 4.2,
  lastBackup: { at: hoursAgo(5), storage: "s3.example.com" },
  firstRepository: { branch: "main", deployedAt: hoursAgo(26) },
  supports: onServer,
  metricsAvailable: true,
  createdAt: hoursAgo(100),
};
const staging = {
  ...shop,
  id: "q8w2e4rt",
  name: "staging",
  status: "updating" as const,
  production: false,
  edition: "community" as const,
  domain: null,
  hostname: "staging.zill.test",
  url: "http://staging.zill.test",
  memoryUsed: null,
  cpuPercent: null,
  lastBackup: null,
  firstRepository: null,
};

function renderList(view: "list" | "cards" = "list") {
  render(<InstancesList teamId="t1" instances={[shop, staging]} view={view} total={2} searching={false} now={now} />);
}

test("as cards: one card per instance, two to a row from lg", () => {
  renderList("cards");
  const grid = screen.getByRole("list", { name: "Instances" });
  expect(grid.className).toContain("lg:grid-cols-2");
  expect(within(grid).getAllByRole("article").map((card) => card.getAttribute("aria-label"))).toEqual([
    "shop",
    "staging",
  ]);
  expect(screen.queryByRole("table")).toBeNull();
});

test("as a list: Name, Status, Server, Version, Edition, Last update, Last backup, CPU and RAM; a row opens the instance", () => {
  renderList("list");
  const table = screen.getByRole("table");
  const headers = within(table).getAllByRole("columnheader").map((header) => header.textContent);
  expect(headers).toEqual(["Name", "Status", "Server", "Version", "Edition", "Last update", "Last backup", "CPU", "RAM"]);

  const [, first, second] = within(table).getAllByRole("row");
  const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);
  expect(cells(first)).toEqual([
    "shopProduction",
    "Running",
    "web-1",
    "17.0",
    "Enterprise",
    "1 d ago",
    "5 h ago, s3.example.com",
    "4.2 %",
    "50 %",
  ]);
  expect(cells(second)).toEqual(["staging", "Updating", "web-1", "17.0", "Community", "–", "Never", "–", "–"]);
  expect(within(first).getByRole("link", { name: /^shop/ }).getAttribute("href")).toBe("/teams/t1/instances/k3x9m2pa");
  expect(within(first).getByRole("meter", { name: "RAM" }).getAttribute("aria-valuetext")).toBe("50 %, 1 GB of 2 GB");
  // CPU and RAM: each header starts where its bar does, over the bar and its number.
  for (const name of ["CPU", "RAM"]) {
    const header = within(table).getByRole("columnheader", { name });
    expect(header.className).not.toContain("text-right");
    const meter = within(first).getByRole("meter", { name }).closest("[data-usage-bar]")!;
    expect(meter.className).not.toContain("justify-end");
    expect(meter.closest("td")!.className).not.toContain("text-right");
  }
});

test("in the cluster: a dash for the CPU share it never has, and for both without metrics-server", () => {
  const clustered = { ...shop, cpuPercent: null };
  const unread = { ...staging, metricsAvailable: false };
  render(<InstancesList teamId="t1" instances={[clustered, unread]} view="list" total={2} searching={false} now={now} />);
  const [, first, second] = screen.getAllByRole("row");
  expect(within(first).getAllByRole("meter").map((meter) => meter.getAttribute("aria-label"))).toEqual(["RAM"]);
  expect(within(second).queryAllByRole("meter")).toEqual([]);
});

test("CPU and RAM are asked again every minute", async () => {
  vi.useFakeTimers();
  renderList();
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(route.refresh).toHaveBeenCalledOnce();
});

test("a search that finds nothing says so inside the list, above its pager", () => {
  route.search = "q=nothing";
  render(<InstancesList teamId="t1" instances={[]} view="list" total={0} searching now={now} />);
  const list = document.querySelector("[data-list]")!;
  const empty = list.querySelector("[data-empty-state]")!;
  expect(empty.textContent).toBe("No instances match the search.");
  expect(empty.nextElementSibling).toBe(list.querySelector("[data-pager]"));
  expect(screen.queryByRole("table")).toBeNull();
});

test("the view switch ends the toolbar; the pager is the list's foot, or under the cards", () => {
  renderList("list");
  const toolbar = document.querySelector("[data-list-toolbar]") as HTMLElement;
  const view = within(toolbar).getByRole("group", { name: "View" });
  expect(toolbar.lastElementChild!.contains(view)).toBe(true);
  expect(toolbar.querySelector("[data-pager]")).toBeNull();
  const list = document.querySelector("[data-list]")!;
  expect(list.lastElementChild!.matches("[data-pager]")).toBe(true);
  expect(list.lastElementChild!.textContent).toContain("1–2 of 2");
  cleanup();

  renderList("cards");
  const grid = screen.getByRole("list", { name: "Instances" });
  expect(grid.nextElementSibling!.matches("[data-pager]")).toBe(true);
  expect(within(document.querySelector("[data-list-toolbar]") as HTMLElement).getByRole("group", { name: "View" })).toBeDefined();
});
