import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { MenuItem } from "@/components/kit/actions-menu";
import { CommandsProvider, usePageActions } from "@/components/kit/commands";
import { SidebarProvider, useSidebar } from "@/components/kit/shell";
import type { components } from "@/lib/api/schema";
import {
  CommandMenu,
  commandGroups,
  goToEntries,
  INSTANCES_SHOWN,
  SEARCH_DEBOUNCE_MS,
  SERVERS_SHOWN,
  type MenuTeam,
} from "./command-menu";
import { onServer } from "@/lib/supports.fixture";

const route = vi.hoisted(() => ({ params: { teamId: "t1" } as { teamId?: string }, pathname: "/teams/t1" }));
const { get, push } = vi.hoisted(() => ({ get: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => route.params,
  usePathname: () => route.pathname,
  useRouter: () => ({ push, refresh: vi.fn() }),
}));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

beforeAll(() => {
  // jsdom has neither; cmdk measures its list and scrolls the active result into view.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  Element.prototype.scrollIntoView ??= () => {};
});

const shop: components["schemas"]["InstanceDto"] = {
  id: "k3x9m2pa",
  name: "shop",
  status: "running",
  production: true,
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
  supports: onServer,
  metricsAvailable: true,
  createdAt: "2026-12-10T10:00:00Z",
};
const web1: components["schemas"]["ServerSummaryDto"] = {
  id: "s1",
  name: "web-1",
  kind: "ssh",
  host: "10.0.0.5",
  port: 22,
  user: "ubuntu",
  status: "unreachable",
  provider: null,
  providerId: null,
  region: null,
  size: null,
  createdAt: "2026-12-10T10:00:00Z",
};
const teams: MenuTeam[] = [
  { id: "t1", name: "Ops", role: "owner" },
  { id: "t2", name: "Shop team", role: "developer" },
];

beforeEach(() => {
  route.params = { teamId: "t1" };
  route.pathname = "/teams/t1";
  get.mockImplementation(async (path: string, { params }: { params: { query: { q?: string } } }) => {
    const q = params.query.q?.toLowerCase() ?? "";
    if (path.endsWith("/instances")) return { data: [shop].filter((i) => i.name.includes(q) || i.hostname.includes(q)) };
    return { data: [web1].filter((s) => s.name.includes(q)) };
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

test("the groups, in the spec's order: Actions, Go to, Instances, Servers, Teams; each left out when nothing in it matches", () => {
  const actions: MenuItem[] = [
    { label: "Remove instance…", destructive: true, onClick: () => {} },
    { label: "Update now", onClick: () => {} },
  ];
  const found = { teamId: "t1", query: "", instances: [shop], servers: [web1] };
  const groups = commandGroups({ query: "", actions, teamId: "t1", role: "owner", teams, found });
  expect(groups.map((group) => group.heading)).toEqual(["Actions", "Go to", "Instances", "Servers", "Teams"]);
  expect(groups[0].entries.map((entry) => entry.label)).toEqual(["Remove instance…", "Update now"]);
  // Instances: the status glyph's word, the version and the server; servers: their address.
  expect(groups[2].entries[0]).toEqual(
    expect.objectContaining({ label: "shop", status: "Running", detail: "17.0, web-1", href: "/teams/t1/instances/k3x9m2pa" }),
  );
  expect(groups[3].entries[0]).toEqual(
    expect.objectContaining({ label: "web-1", status: "Unreachable", detail: "ubuntu@10.0.0.5", href: "/teams/t1/servers/s1" }),
  );
  // The cluster has no address, and is checked rather than bootstrapped.
  const cluster = { ...web1, kind: "cluster" as const, host: null, port: null, user: null, status: "bootstrapping" as const };
  const [entry] = commandGroups({ query: "", actions: [], teamId: "t1", role: "owner", teams, found: { ...found, servers: [cluster] } })[2].entries;
  expect(entry).toEqual(expect.objectContaining({ status: "Checking", detail: "The cluster Zillsh runs in" }));
  // Teams: the user's other teams.
  expect(groups[4].entries.map((entry) => [entry.label, entry.href])).toEqual([["Shop team", "/teams/t2"]]);

  // Every word must match, in any case; the API's own results for this query all show.
  const found2 = { teamId: "t1", query: "shop", instances: [shop], servers: [] };
  expect(
    commandGroups({ query: "shop", actions, teamId: "t1", role: "owner", teams, found: found2 }).map((group) => group.heading),
  ).toEqual(["Instances", "Teams"]);
  expect(
    commandGroups({ query: "UPDATE", actions, teamId: "t1", role: "owner", teams }).map((group) => [
      group.heading,
      group.entries.map((entry) => entry.label),
    ]),
  ).toEqual([["Actions", ["Update now"]]]);
  // An older search's results stay while the next loads, if they match its words.
  expect(
    commandGroups({ query: "web-1", actions: [], teamId: "t1", role: "owner", teams, found }).map((group) => [
      group.heading,
      group.entries.map((entry) => entry.label),
    ]),
  ).toEqual([["Servers", ["web-1"]]]);

  // Go to leaves out what the page's actions already offer (New instance, on Instances).
  const onInstances = commandGroups({
    query: "new",
    actions: [{ label: "New instance", href: "/teams/t1/instances/new", shortcut: "C" }],
    teamId: "t1",
    role: "owner",
    teams,
  });
  expect(onInstances.map((group) => [group.heading, group.entries.map((entry) => [entry.label, entry.keys])])).toEqual([
    ["Actions", [["New instance", ["C"]]]],
  ]);

  // Outside a team: the page's actions and every team, no team pages.
  expect(commandGroups({ query: "", actions: [{ label: "New team", href: "/teams/new" }], teams }).map((g) => g.heading)).toEqual([
    "Actions",
    "Teams",
  ]);
});

test("a disabled action says why after its label, as its button does; the reason is not searched", () => {
  const actions: MenuItem[] = [
    { label: "Log in as…", onClick: () => {}, disabled: true, reason: "Start the instance first" },
    { label: "Start", onClick: () => {} },
    { label: "Back up now", onClick: () => {}, reason: "Not shown while enabled" },
  ];
  const [group] = commandGroups({ query: "", actions, teamId: "t1", role: "owner", teams });
  expect(group.entries.map((entry) => [entry.label, entry.disabled, entry.detail])).toEqual([
    ["Log in as…", true, "Start the instance first"],
    ["Start", undefined, undefined],
    ["Back up now", undefined, undefined],
  ]);
  const started = commandGroups({ query: "start", actions, teamId: "t1", role: "owner", teams });
  expect(started[0].entries.map((entry) => entry.label)).toEqual(["Start"]);
});

test("Go to: the team's pages with their G shortcuts, Integrations, Submodule keys, New instance and Add server for owners and admins only", () => {
  const labels = (role: MenuTeam["role"]) => goToEntries("t1", role).map((entry) => entry.label);
  const before = ["Overview", "Instances", "Servers", "Activity", "Settings", "Members", "Backup storages"];
  const after = ["Notifications", "About"];
  expect(labels("owner")).toEqual([...before, "Integrations", "Submodule keys", ...after, "New instance", "Add server"]);
  expect(labels("admin")).toEqual([...before, "Integrations", "Submodule keys", ...after, "New instance", "Add server"]);
  expect(labels("developer")).toEqual([...before, ...after]);
  expect(goToEntries("t1", "owner").map((entry) => [entry.href, entry.keys?.join(" ")])).toEqual([
    ["/teams/t1", "G O"],
    ["/teams/t1/instances", "G I"],
    ["/teams/t1/servers", "G S"],
    ["/teams/t1/activity", "G A"],
    ["/teams/t1/settings/general", "G T"],
    ["/teams/t1/settings/members", undefined],
    ["/teams/t1/settings/backup-storage", undefined],
    ["/teams/t1/settings/integrations", undefined],
    ["/teams/t1/settings/submodule-keys", undefined],
    ["/teams/t1/settings/notifications", undefined],
    ["/teams/t1/about", undefined],
    ["/teams/t1/instances/new", undefined],
    ["/teams/t1/servers/new", undefined],
  ]);
});

/** A page that offers `actions`, with a field, and the search field's button, in the shell with the menu. */
function Page({ actions }: { actions: MenuItem[] }) {
  usePageActions(actions);
  const shell = useSidebar();
  return (
    <main>
      <button type="button" onClick={shell?.openSearch}>
        Search or jump to…
      </button>
      <input aria-label="Name" />
    </main>
  );
}

function Harness({ actions = [] }: { actions?: MenuItem[] }) {
  const sidebar = useRef<HTMLElement>(null);
  return (
    <SidebarProvider sidebar={sidebar}>
      <CommandsProvider>
        <Page actions={actions} />
        <CommandMenu teams={teams} />
      </CommandsProvider>
    </SidebarProvider>
  );
}

const menu = () => screen.queryByRole("dialog", { name: "Command menu" });
const selected = () => screen.getAllByRole("option").find((option) => option.getAttribute("aria-selected") === "true");
const press = (target: Element, init: KeyboardEventInit) =>
  act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));

test("⌘K opens it from a field: grouped results, arrows move, Enter runs, Esc closes and returns focus", async () => {
  render(<Harness actions={[{ label: "Update now", onClick: () => {} }]} />);
  const field = screen.getByRole("textbox", { name: "Name" });
  field.focus();
  press(field, { key: "k", metaKey: true });

  const dialog = await screen.findByRole("dialog", { name: "Command menu" });
  const input = within(dialog).getByRole("combobox", { name: "Search or jump to…" });
  await waitFor(() => expect(document.activeElement).toBe(input));
  // The empty search lists the team's first instances and servers at once.
  await within(dialog).findByRole("option", { name: /^web-1/ });
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/instances", {
    params: { path: { teamId: "t1" }, query: { q: undefined, limit: INSTANCES_SHOWN } },
  });
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers", {
    params: { path: { teamId: "t1" }, query: { q: undefined, limit: SERVERS_SHOWN } },
  });
  const headings = [...dialog.querySelectorAll("[cmdk-group-heading]")].map((heading) => heading.textContent);
  expect(headings).toEqual(["Actions", "Go to", "Instances", "Servers", "Teams"]);
  // Results are 32px rows, as menu items are, with an icon, the status glyph where there is one, and the shortcut hint.
  const instance = within(dialog).getByRole("option", { name: /^shop/ });
  expect(within(instance).getByRole("img", { name: "Running" })).toBeDefined();
  expect(instance.textContent).toBe("shop17.0, web-1");
  expect(within(dialog).getByRole("option", { name: /^Instances/ }).textContent).toBe("InstancesGthenI");
  expect(instance.className.split(" ")).toContain("h-8");

  // The first result is active; the combobox names it for screen readers.
  expect(selected()?.textContent).toBe("Update now");
  await waitFor(() => expect(input.getAttribute("aria-activedescendant")).toBe(selected()?.id));
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(selected()?.textContent).toBe("OverviewGthenO");
  expect(input.getAttribute("aria-activedescendant")).toBe(selected()?.id);
  fireEvent.keyDown(input, { key: "ArrowUp" });
  expect(selected()?.textContent).toBe("Update now");

  // Esc closes, and focus goes back to the field.
  fireEvent.keyDown(input, { key: "Escape" });
  await waitFor(() => expect(menu()).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(field));

  // From the sidebar's search field; Enter on a server opens its page.
  fireEvent.click(screen.getByRole("button", { name: "Search or jump to…" }));
  const again = await screen.findByRole("combobox", { name: "Search or jump to…" });
  expect((again as HTMLInputElement).value).toBe(""); // a fresh search each time
  fireEvent.change(again, { target: { value: "web-1" } });
  await waitFor(() => expect(selected()?.textContent).toBe("web-1ubuntu@10.0.0.5"));
  await waitFor(() => expect(again.getAttribute("aria-activedescendant")).toBe(selected()?.id));
  expect(within(selected()!).getByRole("img", { name: "Unreachable" })).toBeDefined();
  fireEvent.keyDown(again, { key: "Enter" });
  expect(push).toHaveBeenCalledWith("/teams/t1/servers/s1");
  await waitFor(() => expect(menu()).toBeNull());
});

test("the search waits 150ms after the last key, then asks the list endpoints once", async () => {
  render(<Harness />);
  press(document.body, { key: "k", ctrlKey: true });
  const input = await screen.findByRole("combobox", { name: "Search or jump to…" });
  await screen.findByRole("option", { name: /^web-1/ });
  get.mockClear();

  vi.useFakeTimers();
  fireEvent.change(input, { target: { value: "w" } });
  act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50));
  fireEvent.change(input, { target: { value: "we" } });
  act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50));
  fireEvent.change(input, { target: { value: "web " } });
  act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1));
  expect(get).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(get.mock.calls.map(([path, { params }]) => [path, params.query])).toEqual([
    ["/teams/{teamId}/instances", { q: "web", limit: INSTANCES_SHOWN }],
    ["/teams/{teamId}/servers", { q: "web", limit: SERVERS_SHOWN }],
  ]);
  vi.useRealTimers();
  // The other groups filter at once, without waiting for the search.
  fireEvent.change(input, { target: { value: "activity" } });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["ActivityGthenA"]);
});

test("an action runs its button's own handler, once the menu has closed, so its dialog can open", async () => {
  let menuAtCall: HTMLElement | null = document.body;
  let focusAtCall: Element | null = null;
  const copy = vi.fn(() => {
    menuAtCall = menu();
    focusAtCall = document.activeElement;
  });
  render(
    <Harness
      actions={[
        { label: "Copy database from…", onClick: copy },
        { label: "Restart", onClick: () => {}, disabled: true },
      ]}
    />,
  );
  press(document.body, { key: "k", metaKey: true });
  const dialog = await screen.findByRole("dialog", { name: "Command menu" });
  // A disabled action shows, but cannot run.
  expect(within(dialog).getByRole("option", { name: "Restart" }).getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(within(dialog).getByRole("option", { name: "Copy database from…" }));
  await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
  expect(menuAtCall).toBeNull();
  // Focus is back where it was before the menu opened.
  expect(focusAtCall).toBe(document.body);
});

test("shortcuts: G then I goes to Instances, C runs the list's create action, ? shows every shortcut", async () => {
  render(<Harness actions={[{ label: "New instance", href: "/teams/t1/instances/new", shortcut: "C" }]} />);
  press(document.body, { key: "g" });
  press(document.body, { key: "i" });
  expect(push).toHaveBeenLastCalledWith("/teams/t1/instances");
  press(document.body, { key: "c" });
  expect(push).toHaveBeenLastCalledWith("/teams/t1/instances/new");
  // Not while typing.
  const field = screen.getByRole("textbox", { name: "Name" });
  press(field, { key: "g" });
  press(field, { key: "s" });
  press(field, { key: "c" });
  expect(push).toHaveBeenCalledTimes(2);

  press(document.body, { key: "?", shiftKey: true });
  expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeDefined();
  // The command menu shows the action's hint.
  fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull());
  press(document.body, { key: "k", metaKey: true });
  expect((await screen.findByRole("option", { name: /^New instance/ })).textContent).toBe("New instanceC");
});

test("outside a team: no team pages and no search, the user's teams to switch to", async () => {
  route.params = {};
  route.pathname = "/teams";
  render(<Harness actions={[{ label: "New team", href: "/teams/new" }]} />);
  press(document.body, { key: "k", metaKey: true });
  const dialog = await screen.findByRole("dialog", { name: "Command menu" });
  expect([...dialog.querySelectorAll("[cmdk-group-heading]")].map((heading) => heading.textContent)).toEqual([
    "Actions",
    "Teams",
  ]);
  expect(within(dialog).getAllByRole("option").map((option) => option.textContent)).toEqual(["New team", "Ops", "Shop team"]);
  expect(get).not.toHaveBeenCalled();
  fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "nothing like it" } });
  expect(within(dialog).getByText("No results.")).toBeDefined();
});
