import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CommandsProvider, useCurrentPageActions } from "@/components/kit/commands";
import type { components } from "@/lib/api/schema";
import { InstanceRecord, instanceTabs } from "./instance-record";

const { get, post, del, push, refresh } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post, PATCH: vi.fn(), DELETE: del } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
  usePathname: () => "/teams/t1/instances/k3x9m2pa",
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const base = "/teams/t1/instances/k3x9m2pa";

const instance: components["schemas"]["InstanceDetailDto"] = {
  id: "k3x9m2pa",
  name: "shop",
  status: "running",
  production: false,
  edition: "community",
  serverId: "s1",
  serverName: "web-1",
  odooVersion: "17.0",
  domain: null,
  hostname: "shop.zill.test",
  url: "http://shop.zill.test",
  memoryUsed: null,
  memoryLimit: 2147483648,
  cpuPercent: null,
  lastBackup: null,
  firstRepository: null,
  createdAt: "2026-12-10T10:00:00Z",
  language: "en_US",
  country: "",
  demo: false,
  pythonVersion: "3.10",
  database: "zill_k3x9m2pa",
  managedConf: null,
  currentUpdate: null,
  latestUpdate: null,
};

const labels = (production: boolean, role: "owner" | "admin" | "developer") =>
  instanceTabs(base, production, role).map((tab) => tab.label);

const all = ["Overview", "Repositories", "Updates", "Logs", "Mail", "Shell", "Metrics", "Backups", "Settings"];

test.each([
  [false, "owner", all],
  [false, "developer", all],
  [true, "owner", all.filter((tab) => tab !== "Mail")],
  [true, "admin", all.filter((tab) => tab !== "Mail")],
  [true, "developer", all.filter((tab) => tab !== "Mail" && tab !== "Shell")],
] as const)("production %s, %s: the tabs %j, Overview first, Settings last", (production, role, expected) => {
  expect(labels(production, role)).toEqual(expected);
});

test("each tab is its own URL under the instance", () => {
  expect(instanceTabs(base, false, "owner").map((tab) => tab.href)).toEqual([
    base,
    `${base}/repositories`,
    `${base}/updates`,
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

function renderRecord(role: "owner" | "admin" | "developer", overrides: Partial<typeof instance> = {}) {
  render(
    <InstanceRecord teamId="t1" role={role} instance={{ ...instance, ...overrides }}>
      <p>The tab</p>
    </InstanceRecord>,
  );
}

test("the page bar (crumbs without the team; Update now, Open Odoo, then the menu), then the record header and tabs", async () => {
  renderRecord("owner", { production: true, edition: "enterprise" });

  const bar = document.querySelector("[data-page-bar]") as HTMLElement;
  expect(within(bar).getByRole("navigation", { name: "Breadcrumb" }).textContent).toBe("Instances/shop");
  expect(within(bar).getByRole("link", { name: "Instances" }).getAttribute("href")).toBe("/teams/t1/instances");
  // The record header has the page's heading: the bar's crumb is not a second one.
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  const header = document.querySelector("[data-record-header]") as HTMLElement;
  expect(within(header).getByRole("heading", { level: 1, name: "shop" }).className).toContain("text-title");
  for (const word of ["Production", "Enterprise", "Running"]) expect(within(header).getByText(word)).toBeDefined();
  expect(within(header).getByRole("link", { name: "http://shop.zill.test" })).toBeDefined();
  expect(within(header).getByRole("link", { name: "web-1" }).getAttribute("href")).toBe("/teams/t1/servers/s1");
  expect(within(header).getByText("Odoo 17.0")).toBeDefined();
  expect(header.textContent).not.toContain("·");
  expect(within(header).getByRole("navigation", { name: "Sections" })).toBeDefined();

  const actions = Array.from(bar.querySelectorAll("[data-page-actions] > *")).map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  );
  expect(actions).toEqual(["Update now", "Open Odoo", "More actions"]);
  expect(bar.querySelector("[data-primary-action]")?.getAttribute("href")).toBe("http://shop.zill.test");
  expect(screen.getByText("The tab")).toBeDefined();

  // On production: no copy into it; an owner may remove it.
  expect(await openMenu()).toEqual(["Restart", "Back up now", "---", "Remove instance…"]);
  expect(screen.getByRole("menuitem", { name: "Remove instance…" }).hasAttribute("data-destructive")).toBe(true);
});

test("off production the menu offers Restart, then Copy database from…, and Remove last", async () => {
  renderRecord("admin");
  expect(within(document.querySelector("[data-record-header]") as HTMLElement).getByText("Community")).toBeDefined();
  expect(await openMenu()).toEqual(["Restart", "Copy database from…", "Back up now", "---", "Remove instance…"]);
});

test("an admin on production can't remove it; a developer gets Open Odoo only", async () => {
  renderRecord("admin", { production: true });
  expect(await openMenu()).toEqual(["Restart", "Back up now"]);
  cleanup();

  renderRecord("developer");
  expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
  expect(screen.getByRole("link", { name: "Open Odoo" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
});

test("Back up now queues a backup and says so", async () => {
  post.mockResolvedValue({ data: { id: "bk1" }, response: { ok: true, status: 202 } });
  renderRecord("owner");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Back up now" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/backups", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
  });
  expect((await screen.findByRole("status")).textContent).toBe("A backup of shop is queued.");
});

const restartCall = [
  "/teams/{teamId}/instances/{instanceId}/restart",
  { params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } } },
] as const;

test("Restart off production queues it at once and says so; a 409 shows its message", async () => {
  post.mockResolvedValue({ data: { runId: "r9" }, response: { ok: true, status: 202 } });
  renderRecord("admin");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Restart" })));
  expect(post).toHaveBeenCalledWith(...restartCall);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect((await screen.findByRole("status")).textContent).toBe("A restart of shop is queued.");
  expect(refresh).toHaveBeenCalled();
  cleanup();

  post.mockResolvedValue({
    error: { statusCode: 409, code: "busy", message: "Something is running on this instance: restart it once that finishes" },
    response: { ok: false, status: 409 },
  });
  renderRecord("admin");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Restart" })));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Something is running on this instance: restart it once that finishes",
  );
  expect(screen.queryByRole("status")).toBeNull();
});

test("Restart on production asks first", async () => {
  post.mockResolvedValue({ data: { runId: "r9" }, response: { ok: true, status: 202 } });
  renderRecord("owner", { production: true });
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Restart" })));
  expect(post).not.toHaveBeenCalled();
  const confirm = await screen.findByRole("alertdialog", { name: "Restart shop?" });
  expect(confirm.textContent).toContain("shop is production");
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Restart" })));
  expect(post).toHaveBeenCalledWith(...restartCall);
  expect((await screen.findByRole("status")).textContent).toBe("A restart of shop is queued.");
});

test("Update now opens its dialog; it queues the update and opens its page", async () => {
  post.mockResolvedValue({ data: { update: { id: "u1" } }, response: { ok: true, status: 202 } });
  renderRecord("owner");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Update now" })));
  const dialog = screen.getByRole("dialog", { name: "Update shop now" });
  expect(dialog.textContent).toContain("restarts Odoo");
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Update now" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/updates", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { upgrade: "none" },
  });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith(`${base}/updates/u1`));
});

test("Update now after a failed creation shows the new admin password first", async () => {
  post.mockResolvedValue({ data: { update: { id: "u2" }, adminPassword: "n3w-Pa55" }, response: { ok: true, status: 202 } });
  renderRecord("owner", { status: "failed" });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Update now" })));
  await act(async () =>
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Update now" })),
  );
  const shown = await screen.findByRole("alertdialog", { name: "Admin login for shop" });
  expect(within(shown).getByRole("textbox", { name: "Password" })).toHaveProperty("value", "n3w-Pa55");
  expect(push).not.toHaveBeenCalled();
  fireEvent.click(within(shown).getByRole("button", { name: "Continue" }));
  expect(push).toHaveBeenCalledWith(`${base}/updates/u2`);
});

test("Copy database from… lists the instances on the same server and version, and names what gets replaced", async () => {
  const other = (id: string, name: string, serverId: string, odooVersion: string) => ({
    ...instance,
    id,
    name,
    serverId,
    odooVersion,
    hostname: `${name}.zill.test`,
  });
  get.mockResolvedValue({
    data: [
      other("k3x9m2pa", "shop", "s1", "17.0"),
      other("p1p1p1p1", "prod", "s1", "17.0"),
      other("v1v1v1v1", "old", "s1", "16.0"),
      other("w2w2w2w2", "elsewhere", "s2", "17.0"),
    ],
    response: { ok: true, status: 200 },
  });
  post.mockResolvedValue({ data: { update: { id: "u3" } }, response: { ok: true, status: 202 } });
  renderRecord("owner");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Copy database from…" })));

  const dialog = await screen.findByRole("dialog", { name: "Copy a database into shop" });
  const from = await within(dialog).findByRole("combobox", { name: "Copy from" });
  expect(within(from).getAllByRole("option").map((option) => option.textContent)).toEqual(["prod (prod.zill.test)"]);
  expect(within(dialog).getByRole("radio", { name: /Upgrade all modules/ }).getAttribute("aria-checked")).toBe("true");
  expect(within(dialog).getByText("shop's database and files are replaced")).toBeDefined();

  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Replace shop's database" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/copy", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { fromInstanceId: "p1p1p1p1", upgrade: "all" },
  });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith(`${base}/updates/u3`));
});

test("removing a production instance asks for its name and sends it", async () => {
  del.mockResolvedValue({ data: { runId: "r1" }, response: { ok: true, status: 202 } });
  renderRecord("owner", { production: true });
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove instance…" })));
  const dialog = screen.getByRole("alertdialog", { name: "Remove shop?" });
  const confirm = within(dialog).getByRole("button", { name: "Remove instance" });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Type shop to confirm" }), { target: { value: "shop" } });
  await act(async () => fireEvent.click(confirm));
  expect(del).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { confirmName: "shop" },
  });
  expect(push).toHaveBeenCalledWith("/teams/t1/instances");
});

test("removing an instance off production needs no typed name", async () => {
  del.mockResolvedValue({ data: { runId: "r1" }, response: { ok: true, status: 202 } });
  renderRecord("admin");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove instance…" })));
  const dialog = screen.getByRole("alertdialog", { name: "Remove shop?" });
  expect(within(dialog).queryByRole("textbox")).toBeNull();
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Remove instance" })));
  expect(del).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: {},
  });
});

/** What the command menu reads: the page's actions, in its order. */
function OfferedActions() {
  const actions = useCurrentPageActions();
  return <output aria-label="Offered">{actions.map((action) => action.label).join(", ")}</output>;
}

test.each([
  [
    "owner",
    false,
    "Update now, Open Odoo, Restart, Copy database from…, Back up now, Open shell, Remove instance…",
  ],
  ["owner", true, "Update now, Open Odoo, Restart, Back up now, Open shell, Remove instance…"],
  ["admin", true, "Update now, Open Odoo, Restart, Back up now, Open shell"],
  ["developer", false, "Open Odoo, Open shell"],
  ["developer", true, "Open Odoo"],
] as const)("the command menu's actions for an %s (production: %s): its bar's, for the role, and Open shell", (role, production, offered) => {
  render(
    <CommandsProvider>
      <InstanceRecord teamId="t1" role={role} instance={{ ...instance, production }}>
        <p>The tab</p>
      </InstanceRecord>
      <OfferedActions />
    </CommandsProvider>,
  );
  expect(screen.getByRole("status", { name: "Offered" }).textContent).toBe(offered);
});

test("a command runs the button's own handler: Copy database from… opens its dialog", async () => {
  get.mockResolvedValue({ data: [], response: { ok: true, status: 200 } });
  /** Runs an offered action as the command menu does. */
  function RunCommand({ label }: { label: string }) {
    const action = useCurrentPageActions().find((item) => item.label === label);
    return (
      <button type="button" onClick={action?.onClick}>
        Run {label}
      </button>
    );
  }
  render(
    <CommandsProvider>
      <InstanceRecord teamId="t1" role="owner" instance={instance}>
        <p>The tab</p>
      </InstanceRecord>
      <RunCommand label="Copy database from…" />
    </CommandsProvider>,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Run Copy database from…" })));
  expect(await screen.findByRole("dialog", { name: "Copy a database into shop" })).toBeDefined();
});
