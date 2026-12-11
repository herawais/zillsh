import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Stat, StatStrip } from "./stat-strip";

afterEach(cleanup);

test("the strip is one region of stats, without cards", () => {
  render(
    <StatStrip label="At a glance">
      <Stat label="Instances" value={3} />
      <Stat label="Servers" value={2} />
    </StatStrip>,
  );
  const strip = screen.getByRole("region", { name: "At a glance" });
  expect(strip.querySelectorAll("[data-stat]")).toHaveLength(2);
  // Lines between stats, no boxes: no corners and no shadow on the strip or a stat.
  for (const element of [strip, ...strip.querySelectorAll("[data-stat]")]) {
    expect(element.className).not.toMatch(/rounded|shadow|bg-card/);
  }
});

test("a stat: its value at Stat, its label, and its note line; a link when it has one", () => {
  render(<Stat label="Instances" value={3} notes={[{ text: "of 4 running" }]} href="/teams/t1/instances" />);
  const stat = screen.getByRole("link", { name: "Instances 3 of 4 running" });
  expect(stat.getAttribute("href")).toBe("/teams/t1/instances");
  expect(stat.hasAttribute("data-stat")).toBe(true);
  const value = stat.querySelector("[data-stat-value]")!;
  expect(value.textContent).toBe("3");
  expect(value.className).toContain("text-stat");
  expect(value.className).toContain("tabular-nums");
  // The value shows above the label.
  expect(value.className).toContain("order-1");
  expect(stat.querySelector("[data-stat-label]")!.className).toContain("order-2");
  expect(stat.querySelector("[data-bad]")).toBeNull();
});

test("only the bad part of the note line is red or amber, never the whole stat; parts join with commas", () => {
  render(
    <Stat
      label="Backups"
      value={1}
      notes={[{ text: "of 3 production" }, { text: "2 overdue", bad: "warning" }, { text: "1 failed", bad: "critical" }]}
    />,
  );
  expect(screen.queryByRole("link")).toBeNull();
  const stat = document.querySelector("[data-stat]")!;
  expect(stat.textContent).toBe("Backups1of 3 production, 2 overdue, 1 failed");
  expect(stat.className).not.toMatch(/status-/);
  expect(screen.getByText("of 3 production").className).not.toMatch(/status-/);
  expect(screen.getByText("2 overdue").className).toContain("text-status-warning-text");
  expect(screen.getByText("1 failed").className).toContain("text-status-critical-text");
});

test("while it loads: its label and the shape of its numbers, busy, and no link yet", () => {
  render(<Stat label="Servers" loading href="/teams/t1/servers" />);
  expect(screen.queryByRole("link")).toBeNull();
  const stat = document.querySelector("[data-stat]")!;
  expect(stat.getAttribute("aria-busy")).toBe("true");
  expect(stat.textContent).toBe("Servers");
  expect(stat.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(2);
});
