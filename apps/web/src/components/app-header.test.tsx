import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AppHeader } from "./app-header";

const route = vi.hoisted(() => ({ params: {} as { teamId?: string }, pathname: "/" }));
vi.mock("next/navigation", () => ({
  useParams: () => route.params,
  usePathname: () => route.pathname,
}));

afterEach(cleanup);

function renderHeader() {
  render(
    <AppHeader
      teamSwitcher={<button>Team Ops</button>}
      live={<span>Live</span>}
      notifications={<button>Notifications</button>}
      userMenu={<button>Ada Admin</button>}
    />,
  );
}

test("inside a team: the sections link within it, and the current one is marked", () => {
  route.params = { teamId: "t1" };
  route.pathname = "/teams/t1/settings/members";
  renderHeader();

  expect(screen.getByRole("link", { name: "Zillsh" }).getAttribute("href")).toBe("/");
  const nav = screen.getByRole("navigation", { name: "Main" });
  const links = Array.from(nav.querySelectorAll("a")).map((link) => [link.textContent, link.getAttribute("href")]);
  expect(links).toEqual([
    ["Overview", "/teams/t1"],
    ["Instances", "/teams/t1/instances"],
    ["Servers", "/teams/t1/servers"],
    ["Activity", "/teams/t1/activity"],
    ["Settings", "/teams/t1/settings/general"],
  ]);
  // Every tab of the team's settings is under Settings.
  expect(screen.getByRole("link", { name: "Settings" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Servers" }).getAttribute("aria-current")).toBeNull();
  expect(screen.getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBeNull();

  for (const name of ["Team Ops", "Notifications", "Ada Admin"]) {
    expect(screen.getByRole("button", { name })).toBeDefined();
  }
  expect(screen.getByText("Live")).toBeDefined();
});

test("Overview is current on the team's own page only", () => {
  route.params = { teamId: "t1" };
  route.pathname = "/teams/t1";
  renderHeader();
  expect(screen.getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Instances" }).getAttribute("aria-current")).toBeNull();
});

test("Instances is current on the list and on every instance's pages", () => {
  route.params = { teamId: "t1" };
  route.pathname = "/teams/t1/instances/k3x9m2pa/repositories";
  renderHeader();
  expect(screen.getByRole("link", { name: "Instances" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBeNull();
});

test("outside a team: the sections are shown, disabled", () => {
  route.params = {};
  route.pathname = "/teams/new";
  renderHeader();

  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(nav.querySelectorAll("a")).toHaveLength(0);
  expect(screen.getByText("Servers").getAttribute("aria-disabled")).toBe("true");
});
