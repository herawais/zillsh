import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { InstanceRecord, instanceTabs } from "./instance-record";

const { post, push, refresh } = vi.hoisted(() => ({ post: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post, PATCH: vi.fn(), DELETE: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
  usePathname: () => "/teams/t1/projects/p1/instances/k3x9m2pa",
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const base = "/teams/t1/projects/p1/instances/k3x9m2pa";

const instance: components["schemas"]["InstanceDetailDto"] = {
  id: "k3x9m2pa",
  hostname: "main-acme.zill.test",
  url: "http://main-acme.zill.test",
  status: "running",
  serverId: "s1",
  memoryUsed: null,
  memoryLimit: 2147483648,
  lastBackupAt: null,
  stage: "development",
  branch: "main",
  projectId: "p1",
  projectName: "acme",
  serverName: "web-1",
  odooVersion: "17.0",
  pythonVersion: "3.10",
  database: "zill_k3x9m2pa",
  currentBuild: null,
};

const labels = (stage: "development" | "staging" | "production", role: "owner" | "admin" | "developer") =>
  instanceTabs(base, stage, role).map((tab) => tab.label);

test.each([
  ["development", "developer", ["Overview", "Builds", "Logs", "Mail", "Shell", "Metrics", "Backups", "Settings"]],
  ["staging", "developer", ["Overview", "Builds", "Logs", "Mail", "Shell", "Metrics", "Backups", "Settings"]],
  ["production", "developer", ["Overview", "Builds", "Logs", "Metrics", "Backups", "Settings"]],
  ["production", "admin", ["Overview", "Builds", "Logs", "Shell", "Metrics", "Backups", "Settings"]],
  ["production", "owner", ["Overview", "Builds", "Logs", "Shell", "Metrics", "Backups", "Settings"]],
] as const)("on %s, %s gets the tabs %j: Overview first, Settings last", (stage, role, expected) => {
  expect(labels(stage, role)).toEqual(expected);
});

test("each tab is its own URL under the instance", () => {
  expect(instanceTabs(base, "development", "owner").map((tab) => tab.href)).toEqual([
    base,
    `${base}/builds`,
    `${base}/logs`,
    `${base}/mail`,
    `${base}/shell`,
    `${base}/metrics`,
    `${base}/backups`,
    `${base}/settings`,
  ]);
});

async function openMenu() {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  return Array.from(screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="separator"]')).map(
    (node) => (node.getAttribute("role") === "separator" ? "---" : node.textContent),
  );
}

test("the header: breadcrumb, stage and status, Deploy then Open Odoo, then the menu with Remove branch last, in red", async () => {
  render(
    <InstanceRecord teamId="t1" role="owner" instance={instance}>
      <p>The tab</p>
    </InstanceRecord>,
  );

  expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toBe("Projects/acme/main");
  expect(screen.getByRole("heading", { level: 1, name: "main" })).toBeDefined();
  const header = document.querySelector("[data-page-header]")!;
  expect(header.textContent).toContain("Development");
  expect(header.textContent).toContain("Running");
  expect(screen.getByRole("link", { name: "http://main-acme.zill.test" })).toBeDefined();

  const actions = Array.from(header.querySelectorAll("[data-page-actions] > *")).map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  );
  expect(actions).toEqual(["Deploy", "Open Odoo", "More actions"]);
  expect(header.querySelector("[data-primary-action]")?.getAttribute("href")).toBe("http://main-acme.zill.test");
  expect(screen.getByText("The tab")).toBeDefined();

  expect(await openMenu()).toEqual(["Back up now", "Change stage…", "Copy instance URL", "---", "Remove branch…"]);
  expect(screen.getByRole("menuitem", { name: "Remove branch…" }).hasAttribute("data-destructive")).toBe(true);
});

test("a developer gets Open Odoo and Copy instance URL only", async () => {
  render(
    <InstanceRecord teamId="t1" role="developer" instance={instance}>
      {null}
    </InstanceRecord>,
  );
  expect(screen.queryByRole("button", { name: "Deploy" })).toBeNull();
  expect(screen.getByRole("link", { name: "Open Odoo" })).toBeDefined();
  expect(await openMenu()).toEqual(["Copy instance URL"]);
});

test("an admin on production may back it up, but not change its stage or remove it", async () => {
  render(
    <InstanceRecord teamId="t1" role="admin" instance={{ ...instance, stage: "production" }}>
      {null}
    </InstanceRecord>,
  );
  expect(await openMenu()).toEqual(["Back up now", "Copy instance URL"]);
});

test("Deploy queues a build of the branch and opens its log", async () => {
  post.mockResolvedValue({ data: { id: "b1" }, response: { ok: true, status: 202 } });
  render(
    <InstanceRecord teamId="t1" role="owner" instance={instance}>
      {null}
    </InstanceRecord>,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Deploy" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}/branches/{branch}/builds", {
    params: { path: { teamId: "t1", projectId: "p1", branch: "main" } },
  });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/teams/t1/projects/p1/builds/b1"));
});

test("Back up now queues a backup and says so; Copy instance URL shows the URL when the clipboard is refused", async () => {
  post.mockResolvedValue({ data: { id: "bk1" }, response: { ok: true, status: 202 } });
  render(
    <InstanceRecord teamId="t1" role="owner" instance={instance}>
      {null}
    </InstanceRecord>,
  );
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Back up now" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}/branches/{branch}/backups", {
    params: { path: { teamId: "t1", projectId: "p1", branch: "main" } },
  });
  expect((await screen.findByRole("status")).textContent).toBe("A backup of main is queued.");

  // jsdom has no clipboard, like a browser on plain HTTP.
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Copy instance URL" })));
  expect((await screen.findByRole("status")).textContent).toContain("The URL is http://main-acme.zill.test");
});
