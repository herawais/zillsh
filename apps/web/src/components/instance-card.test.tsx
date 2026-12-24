import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { components } from "@/lib/api/schema";
import { InstanceCard } from "./instance-card";
import { inTheCluster, onServer } from "@/lib/supports.fixture";

afterEach(cleanup);

const now = Date.parse("2026-12-10T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

const instance: components["schemas"]["InstanceDto"] = {
  id: "k3x9m2pa",
  name: "shop",
  status: "running",
  production: false,
  edition: "community",
  serverId: "s1",
  serverName: "web-1",
  odooVersion: "17.0",
  domain: null,
  hostname: "shop.zill.test",
  url: "http://shop.zill.test",
  memoryUsed: 200_278_016, // 191 MB
  memoryLimit: 2_147_483_648, // 2 GB
  cpuPercent: 12.5,
  lastBackup: { at: hoursAgo(3), storage: "s3.eu-central-1.amazonaws.com" },
  firstRepository: { branch: "main", deployedAt: hoursAgo(48) },
  supports: onServer,
  metricsAvailable: true,
  createdAt: hoursAgo(72),
};

function card(overrides: Partial<typeof instance> = {}) {
  render(<InstanceCard teamId="t1" instance={{ ...instance, ...overrides }} now={now} />);
  return screen.getByRole("article", { name: overrides.name ?? "shop" });
}

const valueOf = (article: HTMLElement, term: string) =>
  within(article).getByText(term, { selector: "dt" }).nextElementSibling as HTMLElement;

test("a running instance: name, edition and status; where it runs; backup, CPU and RAM; its branch; Mail and Open Odoo", () => {
  const article = card();
  expect(within(article).getByRole("link", { name: "shop" }).getAttribute("href")).toBe("/teams/t1/instances/k3x9m2pa");
  expect(within(article).getByText("Community")).toBeDefined();
  expect(within(article).queryByText("Production")).toBeNull();
  expect(within(article).getByText("Running")).toBeDefined();
  // Where it runs: properties, each an icon and a value, spaced apart (no middle dots).
  const places = within(article).getByRole("list", { name: "Where it runs" });
  expect(within(places).getAllByRole("listitem").map((item) => [item.getAttribute("title"), item.textContent])).toEqual([
    ["Server", "web-1"],
    ["Version", "Odoo 17.0"],
    ["Host name", "shop.zill.test"],
  ]);
  expect(article.textContent).not.toContain("·");
  // Paper, a Line border, 8px corners, a soft shadow and 16px padding.
  expect(article.className.split(" ")).toEqual(expect.arrayContaining(["rounded-lg", "border", "bg-card", "shadow-xs"]));
  expect(article.firstElementChild!.className.split(" ")).toContain("p-4");

  expect(valueOf(article, "Last backup").textContent).toBe("3 h ago, s3.eu-central-1.amazonaws.com");
  const cpu = within(article).getByRole("meter", { name: "CPU" });
  expect(cpu.getAttribute("aria-valuetext")).toBe("13 %");
  const ram = within(article).getByRole("meter", { name: "RAM" });
  expect(ram.getAttribute("aria-valuetext")).toBe("9.3 %, 191 MB of 2 GB");
  expect(ram.closest("[data-usage-bar]")!.getAttribute("title")).toBe("191 MB of 2 GB");

  expect(within(article).getByText("main, updated 2 d ago")).toBeDefined();
  expect(within(article).getByRole("link", { name: "Mail" }).getAttribute("href")).toBe(
    "/teams/t1/instances/k3x9m2pa/mail",
  );
  const odoo = within(article).getByRole("link", { name: "Open Odoo" });
  expect(odoo.getAttribute("href")).toBe("http://shop.zill.test");
  expect(odoo.getAttribute("target")).toBe("_blank");
});

test("no repository attached: the footer says so", () => {
  const article = card({ firstRepository: null });
  expect(within(article).getByText("No repository")).toBeDefined();
});

test("a repository not deployed yet", () => {
  const article = card({ firstRepository: { branch: "17.0-dev", deployedAt: null } });
  expect(within(article).getByText("17.0-dev, not updated yet")).toBeDefined();
});

test("no reading yet: both bars are empty and read a dash", () => {
  const article = card({ cpuPercent: null, memoryUsed: null });
  for (const name of ["CPU", "RAM"]) {
    const meter = within(article).getByRole("meter", { name });
    expect(meter.childElementCount).toBe(0);
    expect(meter.getAttribute("aria-valuetext")).toBe("No reading");
  }
  expect(within(article).getAllByText("–")).toHaveLength(2);
});

test("production without a backup: the Production tag, Never in amber, and no Mail", () => {
  const article = card({ production: true, edition: "enterprise", lastBackup: null });
  expect(within(article).getByText("Production")).toBeDefined();
  expect(within(article).getByText("Enterprise")).toBeDefined();
  const never = within(valueOf(article, "Last backup")).getByText("Never");
  expect(never.className).toContain("text-status-warning-text");
  expect(within(article).queryByRole("link", { name: "Mail" })).toBeNull();
  expect(within(article).getByRole("link", { name: "Open Odoo" })).toBeDefined();
});

test("off production, never backed up is not a warning", () => {
  const article = card({ lastBackup: null });
  expect(within(valueOf(article, "Last backup")).getByText("Never").className).not.toContain("warning");
});

test("a failed instance says Failed, in words", () => {
  const article = card({ status: "failed" });
  const status = within(article).getByText("Failed");
  expect(status.className).toContain("text-status-critical-text");
});

test("in the cluster: its RAM and Mail, and no share of CPU, which it never has", () => {
  const article = card({ supports: inTheCluster, cpuPercent: null });
  expect(within(article).getAllByRole("term").map((term) => term.textContent)).toEqual(["Last backup", "RAM"]);
  expect(within(article).getByRole("link", { name: "Mail" })).toBeDefined();
});

test("in a cluster without metrics-server: CPU and RAM are unavailable, never an empty bar", () => {
  const article = card({ supports: inTheCluster, metricsAvailable: false, cpuPercent: null, memoryUsed: null });
  expect(within(article).queryAllByRole("meter")).toEqual([]);
  expect(valueOf(article, "CPU, RAM").textContent).toMatch(/^Unavailable: .*metrics-server/);
});

test("what it doesn't support is left out", () => {
  const article = card({ supports: { ...inTheCluster, metrics: false, mail: false }, lastBackup: null });
  expect(within(article).getAllByRole("term").map((term) => term.textContent)).toEqual(["Last backup"]);
  expect(within(article).queryByRole("link", { name: "Mail" })).toBeNull();
  expect(within(article).getByRole("link", { name: "Open Odoo" })).toBeDefined();
});
