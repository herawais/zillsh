import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, test } from "vitest";
import type { components } from "@/lib/api/schema";
import { ServersPanel, UpdatesPanel } from "./overview-charts";

type Series = components["schemas"]["ServerSeriesDto"];
type Day = components["schemas"]["UpdatesDayDto"];

// jsdom measures nothing; the charts only need these to exist.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

const start = Date.parse("2026-12-10T12:00:00Z") - 95 * 15 * 60_000;
/** A server's 96 buckets: `cpu` and `memory` from the last bucket back, null before them. */
const server = (id: string, name: string, cpu: number[] = [42.5], memory: number[] = [61]): Series => ({
  id,
  name,
  points: Array.from({ length: 96 }, (_, n) => {
    const back = 95 - n;
    return {
      t: new Date(start + n * 15 * 60_000).toISOString(),
      cpu: cpu[back] ?? null,
      memory: memory[back] ?? null,
    };
  }),
});

const panel = (name: string) => screen.getByRole("region", { name });
const legend = (region: HTMLElement) =>
  Array.from(within(region).getByRole("list", { name: "Legend" }).querySelectorAll("li"), (item) => item.textContent);

test("servers: CPU and memory as two charts with one legend, a color per server, and the same values as a table", () => {
  render(<ServersPanel series={[server("s1", "web-1", [42.5, 40]), server("s2", "db-1", [10], [20])]} />);
  const region = panel("Servers, last 24 hours");
  expect(region.hasAttribute("aria-busy")).toBe(false);
  expect(legend(region)).toEqual(["web-1", "db-1"]);
  const swatches = [...within(region).getByRole("list", { name: "Legend" }).querySelectorAll("[aria-hidden]")];
  expect(swatches.map((swatch) => (swatch as HTMLElement).style.background)).toEqual(["var(--chart-1)", "var(--chart-2)"]);
  expect(within(region).getByRole("figure", { name: "CPU" })).toBeDefined();
  expect(within(region).getByRole("figure", { name: "Memory" })).toBeDefined();

  fireEvent.click(within(region).getByRole("button", { name: "Show as a table" }));
  const table = within(region).getByRole("table");
  const header = within(table).getAllByRole("columnheader").map((cell) => cell.textContent);
  expect(header).toEqual(["Time", "web-1: CPU, memory", "db-1: CPU, memory"]);
  const rows = within(table).getAllByRole("row").slice(1);
  expect(rows).toHaveLength(96);
  // Newest first; a bucket without a reading says so.
  expect(rows[0].textContent).toContain("42.5 %, 61.0 %");
  expect(rows[0].textContent).toContain("10.0 %, 20.0 %");
  expect(rows[1].textContent).toContain("40.0 %, –");
  expect(rows[1].textContent).toContain("–, –");
  fireEvent.click(within(region).getByRole("button", { name: "Show charts" }));
  expect(within(region).getByRole("figure", { name: "CPU" })).toBeDefined();
});

test("one server: its line, still named in the legend", () => {
  render(<ServersPanel series={[server("s1", "web-1")]} />);
  const region = panel("Servers, last 24 hours");
  expect(legend(region)).toEqual(["web-1"]);
  expect(within(region).getAllByRole("figure")).toHaveLength(2);
});

test("servers past 8: the charts draw the first 8, in the palette's order, and say the table has them all", () => {
  const many = Array.from({ length: 9 }, (_, n) => server(`s${n}`, `web-${n + 1}`));
  render(<ServersPanel series={many} />);
  const region = panel("Servers, last 24 hours");
  expect(legend(region)).toEqual(many.slice(0, 8).map((s) => s.name));
  expect(region.textContent).toContain("The charts show the first 8 of 9 servers; the table lists them all.");
  fireEvent.click(within(region).getByRole("button", { name: "Show as a table" }));
  expect(within(region).getAllByRole("columnheader")).toHaveLength(10);
});

test("servers: no readings yet, and loading, inside the panel", () => {
  render(<ServersPanel series={[]} />);
  const region = panel("Servers, last 24 hours");
  expect(region.textContent).toContain("No server readings in the last 24 hours yet.");
  expect(within(region).queryByRole("figure")).toBeNull();
  expect(within(region).queryByRole("button")).toBeNull();
  cleanup();

  render(<ServersPanel />);
  const loading = panel("Servers, last 24 hours");
  expect(loading.getAttribute("aria-busy")).toBe("true");
  expect(loading.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
});

const days = (counts: [number, number][]): Day[] =>
  counts.map(([succeeded, failed], n) => ({
    day: `2026-12-${String(n + 1).padStart(2, "0")}`,
    succeeded,
    failed,
  }));

test("updates: a stacked bar a day with its legend, and the days as a table, newest first", () => {
  const fourteen = days(Array.from({ length: 14 }, (_, n): [number, number] => (n === 13 ? [3, 1] : [n % 2, 0])));
  render(<UpdatesPanel days={fourteen} />);
  const region = panel("Updates, last 14 days");
  expect(legend(region)).toEqual(["Succeeded", "Failed"]);
  expect(within(region).getByRole("figure", { name: /Updates a day: 10 in the last 14 days, 1 failed/ })).toBeDefined();

  fireEvent.click(within(region).getByRole("button", { name: "Show as a table" }));
  const rows = within(within(region).getByRole("table")).getAllByRole("row");
  expect(rows.map((row) => row.textContent)).toHaveLength(15);
  expect(rows[1].textContent).toBe("Dec 1431");
  expect(rows[2].textContent).toBe("Dec 1300");
});

test("updates: none in 14 days, and loading, inside the panel", () => {
  render(<UpdatesPanel days={days(Array.from({ length: 14 }, (): [number, number] => [0, 0]))} />);
  const region = panel("Updates, last 14 days");
  expect(region.textContent).toContain("No updates ended in the last 14 days.");
  expect(within(region).queryByRole("figure")).toBeNull();
  cleanup();

  render(<UpdatesPanel />);
  expect(panel("Updates, last 14 days").getAttribute("aria-busy")).toBe("true");
});
