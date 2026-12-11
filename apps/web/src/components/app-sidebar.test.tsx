import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emitLiveEvent } from "@/components/live/use-live-events";
import { AppShell } from "./app-sidebar";

const route = vi.hoisted(() => ({
  params: {} as { teamId?: string },
  pathname: "/teams",
  /** While set, the path is not known yet: what reads it suspends, as at request time. */
  pending: undefined as Promise<void> | undefined,
}));
vi.mock("next/navigation", () => ({
  useParams: () => route.params,
  usePathname: () => {
    if (route.pending) throw route.pending;
    return route.pathname;
  },
}));
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

/** The totals the list endpoints send, by what was asked. */
let totals: { instances: number; servers: number; failed: number; unreachable: number };

beforeEach(() => {
  document.cookie = "zill_sidebar=; path=/; max-age=0";
  delete document.documentElement.dataset.sidebar;
  totals = { instances: 12, servers: 3, failed: 0, unreachable: 0 };
  get.mockImplementation(async (path: string, { params }: { params: { query: { status?: string } } }) => {
    const total = path.endsWith("/instances") ? totals.instances : totals[params.query.status as "failed" | "unreachable"] ?? totals.servers;
    return { data: [], response: new Response("[]", { headers: { "X-Total-Count": String(total) } }) };
  });
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const shell = () => (
  <AppShell
    teamSwitcher={<button type="button">Team Ops</button>}
    live={<span>Live</span>}
    notifications={<button type="button">Notifications</button>}
    userMenu={<button type="button">Account</button>}
  >
    <main>
      <input aria-label="Name" />
    </main>
  </AppShell>
);
let view: ReturnType<typeof render>;

async function renderShell(at: { teamId?: string; pathname: string }) {
  route.params = at.teamId ? { teamId: at.teamId } : {};
  route.pathname = at.pathname;
  view = render(shell());
  // The counts load after the first render.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return screen.getByRole("complementary", { name: "Sidebar" });
}

const sectionLinks = (sidebar: HTMLElement) =>
  within(within(sidebar).getByRole("navigation", { name: "Main" }))
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")]);

test("inside a team: the switcher, Overview, Instances, Servers and Activity with their counts, Settings at the foot", async () => {
  const sidebar = await renderShell({ teamId: "t1", pathname: "/teams/t1/instances/k3x9m2pa/logs" });
  // 224px on Rail, with a Line at its edge; not the page's banner, which the top bar is.
  expect(sidebar.tagName).toBe("ASIDE");
  expect(sidebar.className).toEqual(expect.stringContaining("w-56"));
  expect(sidebar.className).toEqual(expect.stringContaining("bg-rail"));
  expect(sidebar.className).toEqual(expect.stringContaining("border-r"));

  // The switcher in a 44px row with a Line under it across the sidebar, which meets the top bar's.
  const switcher = within(sidebar).getByRole("button", { name: "Team Ops" });
  const top = switcher.closest("[data-sidebar-top]")!;
  expect(top).toBe(sidebar.firstElementChild);
  for (const name of ["h-11", "border-b", "-mx-2", "px-2", "lg:collapsed:-mx-1.5"])
    expect(top.className.split(" ")).toContain(name);

  expect(sectionLinks(sidebar)).toEqual([
    ["Overview", "/teams/t1", null],
    ["Instances12", "/teams/t1/instances", "page"], // current anywhere under it
    ["Servers3", "/teams/t1/servers", null],
    ["Activity", "/teams/t1/activity", null],
    ["Settings", "/teams/t1/settings/general", null],
  ]);
  expect(within(sidebar).queryByRole("img", { name: /Failed|Unreachable/ })).toBeNull();
  // The current one: the Selected surface and an indigo marker.
  const current = within(sidebar).getByRole("link", { name: /Instances/ });
  expect(current.className).toEqual(expect.stringContaining("bg-selected"));
  expect(current.className).toEqual(expect.stringContaining("before:bg-primary"));

  // One row each from the list endpoints, for their totals.
  const path = { teamId: "t1" };
  expect(get.mock.calls).toEqual([
    ["/teams/{teamId}/instances", { params: { path, query: { limit: 1 } } }],
    ["/teams/{teamId}/servers", { params: { path, query: { limit: 1 } } }],
    ["/teams/{teamId}/servers", { params: { path, query: { limit: 1, status: "failed" } } }],
    ["/teams/{teamId}/servers", { params: { path, query: { limit: 1, status: "unreachable" } } }],
  ]);

  // The foot: Settings, then the collapse button, its icon under the sections' icons.
  const collapse = within(sidebar).getByRole("button", { name: "Collapse sidebar" });
  expect(collapse.className.split(" ")).toEqual(expect.arrayContaining(["h-7", "px-2"]));
  expect(sidebar.lastElementChild!.contains(collapse)).toBe(true);
  expect(sidebar.lastElementChild!.className).toContain("max-lg:hidden");

  // What moved to the top bar is not in the sidebar.
  expect(within(sidebar).queryByRole("button", { name: /Search or jump to/ })).toBeNull();
  for (const name of ["Notifications", "Account"]) expect(within(sidebar).queryByRole("button", { name })).toBeNull();
  expect(within(sidebar).queryByText("Live")).toBeNull();
  expect(within(screen.getByRole("banner", { name: "Top bar" })).getByRole("button", { name: "Notifications" })).toBeDefined();
});

test("Servers shows a red glyph when one has failed or is unreachable, failed first", async () => {
  totals = { instances: 2, servers: 3, failed: 1, unreachable: 1 };
  let sidebar = await renderShell({ teamId: "t1", pathname: "/teams/t1" });
  const servers = within(sidebar).getByRole("link", { name: /Servers/ });
  expect(within(servers).getByRole("img", { name: "Failed" })).toBeDefined();
  expect(sectionLinks(sidebar)[0]).toEqual(["Overview", "/teams/t1", "page"]);
  cleanup();

  totals = { instances: 2, servers: 3, failed: 0, unreachable: 2 };
  sidebar = await renderShell({ teamId: "t1", pathname: "/teams/t1/settings/members" });
  expect(within(within(sidebar).getByRole("link", { name: /Servers/ })).getByRole("img", { name: "Unreachable" })).toBeDefined();
  expect(sectionLinks(sidebar).at(-1)).toEqual(["Settings", "/teams/t1/settings/general", "page"]);
});

test("the counts load again, once, after a burst of instance or server events", async () => {
  await renderShell({ teamId: "t1", pathname: "/teams/t1" });
  expect(get).toHaveBeenCalledTimes(4);
  vi.useFakeTimers();
  totals.instances = 13;
  act(() => {
    emitLiveEvent({ type: "changed", kind: "instance", id: "k3x9m2pa" });
    emitLiveEvent({ type: "changed", kind: "server", id: "s1" });
    emitLiveEvent({ type: "changed", kind: "member", id: "u2" });
  });
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(get).toHaveBeenCalledTimes(8);
  expect(screen.getByRole("link", { name: /Instances/ }).textContent).toBe("Instances13");

  act(() => emitLiveEvent({ type: "changed", kind: "member", id: "u2" }));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(get).toHaveBeenCalledTimes(8);
});

test("outside a team: no sections, the same shell", async () => {
  const sidebar = await renderShell({ pathname: "/teams" });
  expect(within(within(sidebar).getByRole("navigation", { name: "Main" })).queryAllByRole("link")).toHaveLength(0);
  expect(within(sidebar).getByRole("button", { name: "Team Ops" })).toBeDefined();
  expect(within(sidebar).getByRole("button", { name: "Collapse sidebar" })).toBeDefined();
  expect(get).not.toHaveBeenCalled();
});

test("it collapses to icons with its button or [, kept in a cookie; [ in a field types a [", async () => {
  const sidebar = await renderShell({ teamId: "t1", pathname: "/teams/t1" });
  expect(document.documentElement.dataset.sidebar).toBe("expanded");
  // 48px from 1024px when collapsed (the collapsed: variant reads <html data-sidebar>).
  expect(sidebar.className).toEqual(expect.stringContaining("lg:collapsed:w-12"));

  fireEvent.click(within(sidebar).getByRole("button", { name: "Collapse sidebar" }));
  expect(document.documentElement.dataset.sidebar).toBe("collapsed");
  expect(document.cookie).toContain("zill_sidebar=collapsed");
  const expand = within(sidebar).getByRole("button", { name: "Expand sidebar" });
  expect(expand.getAttribute("aria-keyshortcuts")).toBe("[");
  // Its words stay for screen readers.
  expect(within(sidebar).getByRole("link", { name: /Instances/ })).toBeDefined();

  act(() => {
    fireEvent.keyDown(document.body, { key: "[" });
  });
  expect(document.documentElement.dataset.sidebar).toBe("expanded");
  expect(document.cookie).toContain("zill_sidebar=expanded");

  act(() => {
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Name" }), { key: "[" });
  });
  expect(document.documentElement.dataset.sidebar).toBe("expanded");
});

test("collapsed in the cookie, it starts collapsed", async () => {
  document.cookie = "zill_sidebar=collapsed; path=/";
  const sidebar = await renderShell({ teamId: "t1", pathname: "/teams/t1" });
  expect(document.documentElement.dataset.sidebar).toBe("collapsed");
  expect(within(sidebar).getByRole("button", { name: "Expand sidebar" })).toBeDefined();
});

test("below 1024px the top bar's menu button opens it as a sheet: the page and the top bar inert, Escape closes it and focus goes back", async () => {
  const sidebar = await renderShell({ teamId: "t1", pathname: "/teams/t1" });
  const topBar = screen.getByRole("banner", { name: "Top bar" });
  const menu = within(topBar).getByRole("button", { name: "Open navigation" });
  expect(menu.getAttribute("aria-controls")).toBe("sidebar");
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  expect(sidebar.id).toBe("sidebar");

  menu.focus();
  fireEvent.click(menu);
  expect(sidebar.getAttribute("data-sheet")).toBe("open");
  expect(document.querySelector("[data-content]")!.hasAttribute("inert")).toBe(true);
  expect(document.querySelector("[data-content]")!.contains(topBar)).toBe(true);
  expect(sidebar.contains(document.activeElement)).toBe(true);

  // A browser refuses focus inside an inert page (jsdom doesn't): the page is no longer
  // inert when the button takes focus back.
  let inertWhenFocused: boolean | undefined;
  const focus = menu.focus.bind(menu);
  menu.focus = () => {
    inertWhenFocused = document.querySelector("[data-content]")!.hasAttribute("inert");
    focus();
  };
  act(() => {
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  });
  expect(sidebar.hasAttribute("data-sheet")).toBe(false);
  expect(document.querySelector("[data-content]")!.hasAttribute("inert")).toBe(false);
  expect(inertWhenFocused).toBe(false);
  expect(document.activeElement).toBe(menu);
});

test("a sheet opened before the shell knows the page's path stays open when it learns it; a navigation closes it", async () => {
  // Hydrated, but the boundary that reads the path has not resolved yet.
  let known!: () => void;
  route.pending = new Promise<void>((resolve) => {
    known = () => {
      route.pending = undefined;
      resolve();
    };
  });
  const sidebar = await renderShell({ teamId: "t1", pathname: "/teams/t1" });
  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  expect(sidebar.getAttribute("data-sheet")).toBe("open");

  // The path arrives: that is not a navigation.
  await act(async () => known());
  expect(sidebar.getAttribute("data-sheet")).toBe("open");

  // A navigation is.
  route.pathname = "/teams/t1/servers";
  act(() => view.rerender(shell()));
  expect(sidebar.hasAttribute("data-sheet")).toBe(false);
  expect(document.querySelector("[data-content]")!.hasAttribute("inert")).toBe(false);
});
