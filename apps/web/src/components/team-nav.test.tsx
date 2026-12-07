import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TeamNav } from "./team-nav";

const params = vi.hoisted(() => ({ value: {} as { teamId?: string } }));
vi.mock("next/navigation", () => ({
  useParams: () => params.value,
  usePathname: () => "/teams/t1/members",
}));

// jsdom has no matchMedia; the sidebar uses it to detect mobile screens.
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
})) as unknown as typeof window.matchMedia;

afterEach(cleanup);

const teams = [
  { id: "t1", name: "Ops" },
  { id: "t2", name: "Staging" },
];

function renderNav() {
  render(
    <SidebarProvider>
      <TeamNav teams={teams} />
    </SidebarProvider>,
  );
}

test("inside a team: the switcher names it and the pages link within it", () => {
  params.value = { teamId: "t1" };
  renderNav();

  expect(screen.getByRole("button", { name: "Team Ops" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Projects" })).toHaveProperty("disabled", true);
  for (const [name, href] of [
    ["Servers", "/teams/t1/servers"],
    ["Members", "/teams/t1/members"],
    ["Settings", "/teams/t1/settings"],
  ]) {
    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
  }
});

test("outside a team: the switcher asks for one and the pages are disabled", () => {
  params.value = {};
  renderNav();

  expect(screen.getByRole("button", { name: "Choose a team" })).toBeDefined();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByRole("button", { name: "Servers" })).toHaveProperty("disabled", true);
});
