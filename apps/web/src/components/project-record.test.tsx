import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ProjectRecord } from "./project-record";

const { post, router } = vi.hoisted(() => ({ post: vi.fn(), router: { push: vi.fn(), refresh: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post, DELETE: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/teams/t1/projects/p1/builds" }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const team = { id: "t1", name: "Ops" };
const project = {
  id: "p1",
  name: "acme-addons",
  gitUrl: "git@github.com:acme/addons.git",
  odooVersion: "17.0",
  serverName: "box-1",
  branches: ["main", "staging"],
};

test("the header: Deploy a branch at top right, then ⋯ with Settings and, last, Remove project in red", async () => {
  render(
    <ProjectRecord team={team} project={project} canManage>
      <p>tab</p>
    </ProjectRecord>,
  );
  expect(screen.getByRole("heading", { level: 1, name: "acme-addons" })).toBeDefined();
  expect(screen.getByText("git@github.com:acme/addons.git")).toBeDefined();
  expect(screen.getByText("Server: box-1")).toBeDefined();

  const actions = document.querySelector("[data-page-actions]") as HTMLElement;
  expect(within(actions).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
    "Deploy a branch",
    "More actions",
  ]);
  expect(screen.getByRole("button", { name: "Deploy a branch" }).hasAttribute("data-primary-action")).toBe(true);

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual(["Settings", "Remove project…"]);
  expect(items[1].hasAttribute("data-destructive")).toBe(true);
  // Nothing else on the page removes the project.
  expect(screen.queryByRole("button", { name: /Remove project/ })).toBeNull();

  await act(async () => fireEvent.click(items[1]));
  expect(screen.getByRole("alertdialog", { name: "Remove acme-addons?" })).toBeDefined();
});

test("the tabs: Pipeline first, Settings last, each its own URL, the current one marked", () => {
  render(
    <ProjectRecord team={team} project={project} canManage>
      <p>tab</p>
    </ProjectRecord>,
  );
  const tabs = within(screen.getByRole("navigation", { name: "Sections" })).getAllByRole("link");
  expect(tabs.map((tab) => [tab.textContent, tab.getAttribute("href")])).toEqual([
    ["Pipeline", "/teams/t1/projects/p1"],
    ["Builds", "/teams/t1/projects/p1/builds"],
    ["Backups", "/teams/t1/projects/p1/backups"],
    ["Activity", "/teams/t1/projects/p1/activity"],
    ["Settings", "/teams/t1/projects/p1/settings"],
  ]);
  expect(tabs[1].getAttribute("aria-current")).toBe("page");
});

test("Deploy a branch asks for its name, then queues it and opens its log", async () => {
  post.mockResolvedValue({ data: { id: "b1" }, response: { ok: true, status: 201 } });
  render(
    <ProjectRecord team={team} project={project} canManage>
      <p>tab</p>
    </ProjectRecord>,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Deploy a branch" })));
  const dialog = screen.getByRole("dialog", { name: "Deploy a branch" });
  const deploy = within(dialog).getByRole("button", { name: "Deploy" });
  expect(deploy).toHaveProperty("disabled", true);
  expect(within(dialog).getAllByRole("button").map((b) => b.textContent)).toEqual(["Cancel", "Deploy"]);

  fireEvent.change(within(dialog).getByRole("combobox", { name: "Branch" }), { target: { value: "feature/x" } });
  await act(async () => fireEvent.click(deploy));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}/branches/{branch}/builds", {
    params: { path: { teamId: "t1", projectId: "p1", branch: "feature/x" } },
  });
  expect(router.push).toHaveBeenCalledWith("/teams/t1/projects/p1/builds/b1");
  // The layout stays while the build opens: the dialog closes itself.
  expect(screen.queryByRole("dialog", { name: "Deploy a branch" })).toBeNull();
});

test("developers get no Deploy a branch, and no Remove project in the ⋯", async () => {
  render(
    <ProjectRecord team={team} project={project} canManage={false}>
      <p>tab</p>
    </ProjectRecord>,
  );
  expect(screen.queryByRole("button", { name: "Deploy a branch" })).toBeNull();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Settings"]);
});
