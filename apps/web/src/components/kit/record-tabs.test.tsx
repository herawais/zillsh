import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { RecordTabs } from "./record-tabs";

const pathname = vi.hoisted(() => ({ value: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.value }));

afterEach(cleanup);

const base = "/teams/t1/projects/p1/instances/i1";
const tabs = [
  { label: "Overview", href: base },
  { label: "Builds", href: `${base}/builds` },
  { label: "Settings", href: `${base}/settings` },
];

const current = () =>
  screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.textContent);

test("RecordTabs marks the current tab with aria-current", () => {
  pathname.value = `${base}/builds`;
  const { rerender } = render(<RecordTabs tabs={tabs} />);
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(
    tabs.map((tab) => tab.href),
  );
  expect(current()).toEqual(["Builds"]);

  // The overview matches only itself, not every page under it.
  pathname.value = base;
  rerender(<RecordTabs tabs={tabs} />);
  expect(current()).toEqual(["Overview"]);

  // A page under a tab belongs to that tab.
  pathname.value = `${base}/builds/b7`;
  rerender(<RecordTabs tabs={tabs} />);
  expect(current()).toEqual(["Builds"]);

  // "settings" is not "settings-old".
  pathname.value = `${base}/settings-old`;
  rerender(<RecordTabs tabs={tabs} />);
  expect(current()).toEqual(["Overview"]);
});
