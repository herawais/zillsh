import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ProjectsList, type ProjectRow } from "./projects-list";

vi.mock("@/lib/api/client", () => ({ api: { DELETE: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

afterEach(cleanup);

const projects: ProjectRow[] = [
  { id: "p1", name: "acme-addons", gitUrl: "git@github.com:acme/addons.git", odooVersion: "17.0", server: "web-1", branches: 3, created: "Dec 8, 2026" },
  { id: "p2", name: "shop", gitUrl: "https://github.com/acme/shop.git", odooVersion: "19.0", server: "web-2", branches: 0, created: "Dec 1, 2026" },
];
const rows = () => screen.getAllByRole("row").slice(1); // after the header

test("search finds a project by name or repository; the version filter narrows it; the count follows", () => {
  render(<ProjectsList teamId="t1" projects={projects} canManage />);
  expect(screen.getByText("2 projects")).toBeDefined();

  fireEvent.change(screen.getByRole("searchbox", { name: "Search projects" }), { target: { value: "acme/shop" } });
  expect(rows().map((row) => row.textContent)).toEqual([expect.stringContaining("shop")]);
  expect(screen.getByText("1 project")).toBeDefined();

  fireEvent.change(screen.getByRole("searchbox", { name: "Search projects" }), { target: { value: "" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Odoo version" }), { target: { value: "17.0" } });
  expect(rows()).toHaveLength(1);
  expect(screen.getByRole("link", { name: "acme-addons" }).getAttribute("href")).toBe("/teams/t1/projects/p1");

  fireEvent.change(screen.getByRole("combobox", { name: "Odoo version" }), { target: { value: "16.0" } });
  expect(screen.getByText("No projects match the search.")).toBeDefined();
});

test("a row's menu lists Remove project last, in red, and it asks for the project's name", async () => {
  render(<ProjectsList teamId="t1" projects={projects} canManage />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Actions for acme-addons" })));
  const items = screen.getAllByRole("menuitem");
  expect(items.at(-1)?.textContent).toBe("Remove project…");
  expect(items.at(-1)?.hasAttribute("data-destructive")).toBe(true);

  await act(async () => fireEvent.click(items.at(-1)!));
  expect(screen.getByRole("alertdialog", { name: "Remove acme-addons?" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Remove project" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("textbox", { name: "Type acme-addons to confirm" })).toBeDefined();
});

test("developers get no row menu, and an empty team says so in the list", () => {
  render(<ProjectsList teamId="t1" projects={projects} canManage={false} />);
  expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  cleanup();
  render(<ProjectsList teamId="t1" projects={[]} canManage />);
  expect(screen.getByText("No projects yet.")).toBeDefined();
});
