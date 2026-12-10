import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { StatTile } from "./stat-tile";

afterEach(cleanup);

test("a label, the big number and its small line; a link when it has one", () => {
  render(<StatTile label="Instances" value={3} notes={[{ text: "of 4 running" }]} href="/teams/t1/instances" />);
  const tile = screen.getByRole("link", { name: "Instances 3 of 4 running" });
  expect(tile.getAttribute("href")).toBe("/teams/t1/instances");
  expect(tile.hasAttribute("data-stat-tile")).toBe(true);
  expect(tile.querySelector("[data-bad]")).toBeNull();
});

test("only the bad part of the small line is red or amber, never the whole tile", () => {
  render(
    <StatTile
      label="Backups"
      value={1}
      notes={[{ text: "of 3 production" }, { text: "2 overdue", bad: "warning" }, { text: "1 failed", bad: "critical" }]}
    />,
  );
  expect(screen.queryByRole("link")).toBeNull();
  const tile = document.querySelector("[data-stat-tile]")!;
  expect(tile.textContent).toBe("Backups1of 3 production · 2 overdue · 1 failed");
  expect(tile.className).not.toMatch(/status-/);
  expect(screen.getByText("of 3 production").className).not.toMatch(/status-/);
  expect(screen.getByText("2 overdue").className).toContain("text-status-warning-text");
  expect(screen.getByText("1 failed").className).toContain("text-status-critical-text");
});

test("while it loads: its label and the shape of its numbers, busy, and no link yet", () => {
  render(<StatTile label="Servers" loading href="/teams/t1/servers" />);
  expect(screen.queryByRole("link")).toBeNull();
  const tile = document.querySelector("[data-stat-tile]")!;
  expect(tile.getAttribute("aria-busy")).toBe("true");
  expect(tile.textContent).toBe("Servers");
  expect(tile.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(2);
});
