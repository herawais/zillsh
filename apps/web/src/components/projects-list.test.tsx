import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ProjectsList, type ProjectRow } from "./projects-list";

vi.mock("@/lib/api/client", () => ({ api: { DELETE: vi.fn() } }));
const { router } = vi.hoisted(() => ({ router: { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/teams/t1/projects",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const projects: ProjectRow[] = [
  { id: "p1", name: "acme-addons", gitUrl: "git@github.com:acme/addons.git", odooVersion: "17.0", server: "web-1", branches: 3, created: "Dec 8, 2026" },
  { id: "p2", name: "shop", gitUrl: "https://github.com/acme/shop.git", odooVersion: "19.0", server: "web-2", branches: 0, created: "Dec 1, 2026" },
];
const rows = () => screen.getAllByRole("row").slice(1); // after the header

test("search and the version filter ask the API through the URL; the pager shows the total", async () => {
  render(<ProjectsList teamId="t1" projects={projects} total={30} searching={false} canManage />);
  expect(document.querySelector("[data-pager]")!.textContent).toContain("1–25 of 30");
  expect(rows()).toHaveLength(2);
  expect(screen.getByRole("link", { name: "acme-addons" }).getAttribute("href")).toBe("/teams/t1/projects/p1");

  fireEvent.change(screen.getByRole("searchbox", { name: "Search projects" }), { target: { value: "acme/shop" } });
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith("/teams/t1/projects?q=acme%2Fshop", { scroll: false }),
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Odoo version" }), { target: { value: "17.0" } });
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith("/teams/t1/projects?odooVersion=17.0", { scroll: false }),
  );
});

test("a row's menu lists Remove project last, in red, and it asks for the project's name", async () => {
  render(<ProjectsList teamId="t1" projects={projects} total={2} searching={false} canManage />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Actions for acme-addons" })));
  const items = screen.getAllByRole("menuitem");
  expect(items.at(-1)?.textContent).toBe("Remove project…");
  expect(items.at(-1)?.hasAttribute("data-destructive")).toBe(true);

  await act(async () => fireEvent.click(items.at(-1)!));
  expect(screen.getByRole("alertdialog", { name: "Remove acme-addons?" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Remove project" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("textbox", { name: "Type acme-addons to confirm" })).toBeDefined();
});

test("developers get no row menu; an empty team and an empty search say so in the list", () => {
  render(<ProjectsList teamId="t1" projects={projects} total={2} searching={false} canManage={false} />);
  expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  cleanup();
  render(<ProjectsList teamId="t1" projects={[]} total={0} searching={false} canManage />);
  expect(screen.getByText("No projects yet.")).toBeDefined();
  cleanup();
  render(<ProjectsList teamId="t1" projects={[]} total={0} searching canManage />);
  expect(screen.getByText("No projects match the search.")).toBeDefined();
});
