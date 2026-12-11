import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PageBar } from "@/components/kit/page-bar";
import { useSidebar } from "@/components/kit/shell";
import { AppShell } from "./app-sidebar";
import { NotificationBell } from "./notification-bell";
import { UserMenu } from "./user-menu";

const route = vi.hoisted(() => ({ params: {} as { teamId?: string }, pathname: "/teams" }));
vi.mock("next/navigation", () => ({
  useParams: () => route.params,
  usePathname: () => route.pathname,
}));
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: vi.fn() } }));

beforeEach(() => {
  document.cookie = "zill_sidebar=; path=/; max-age=0";
  get.mockImplementation(async (path: string) => {
    if (path.endsWith("/notifications")) return { data: { items: [], unread: 2 } };
    // The sidebar's counts.
    return { data: [], response: new Response("[]", { headers: { "X-Total-Count": "1" } }) };
  });
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Stands in for the command menu: says whether the shell has it open. */
function MenuProbe() {
  const shell = useSidebar();
  return <output aria-label="Command menu">{shell?.searchOpen ? "open" : "closed"}</output>;
}

async function renderShell(at: { teamId?: string } = { teamId: "t1" }) {
  route.params = at.teamId ? { teamId: at.teamId } : {};
  route.pathname = at.teamId ? `/teams/${at.teamId}/instances` : "/teams";
  render(
    <AppShell
      teamSwitcher={<button type="button">Team Ops</button>}
      live={at.teamId && <span role="status">Live</span>}
      notifications={<NotificationBell />}
      userMenu={<UserMenu name="Ada Lovelace" email="ada@example.com" />}
      commandMenu={<MenuProbe />}
    >
      <main>
        <PageBar breadcrumb={[{ label: "Instances" }]} />
      </main>
    </AppShell>,
  );
  // The bell and the sidebar's counts load after the first render.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return screen.getByRole("banner", { name: "Top bar" });
}

const classes = (element: Element) => element.className.split(" ");

test("beside the sidebar, above the page: a 44px sticky band on Paper with a Line under it, the page's one banner", async () => {
  const topBar = await renderShell();
  expect(topBar.tagName).toBe("HEADER");
  expect(screen.getAllByRole("banner")).toEqual([topBar]);
  expect(classes(topBar)).toEqual(
    expect.arrayContaining(["sticky", "top-0", "h-11", "border-b", "bg-background", "px-(--inset)"]),
  );
  expect(topBar.className).not.toContain("shadow");

  // The content area's first child, before the page; the sidebar is beside it, not in it.
  const content = document.querySelector("[data-content]")!;
  expect(content.firstElementChild).toBe(topBar);
  expect(topBar.nextElementSibling).toBe(screen.getByRole("main"));
  expect(topBar.contains(screen.getByRole("complementary", { name: "Sidebar" }))).toBe(false);
  // The content area sets the inset the top bar and the page's bands share: 16px, 24px from 768px.
  expect(classes(content)).toEqual(expect.arrayContaining(["[--inset:--spacing(4)]", "md:[--inset:--spacing(6)]"]));

  // The page bar keeps its place under it and sticks just below it, without a menu button.
  const bar = document.querySelector("[data-page-bar]")!;
  expect(classes(bar)).toEqual(expect.arrayContaining(["sticky", "top-11"]));
  expect(within(bar as HTMLElement).queryByRole("button", { name: "Open navigation" })).toBeNull();
});

test("in the middle, the search field opens the command menu; below 768px it is a 28px icon button", async () => {
  const topBar = await renderShell();
  const search = within(topBar).getByRole("button", { name: "Search or jump to…" });
  expect(search.textContent).toBe("Search or jump to…⌘K");
  expect(search.getAttribute("aria-keyshortcuts")).toBe("Meta+K");
  expect(search.getAttribute("aria-haspopup")).toBe("dialog");
  expect(search.hasAttribute("disabled")).toBe(false);

  // The middle of three columns whose sides are equal: centered in the content
  // area, 28px tall and up to 480px wide; just its icon below 768px.
  expect(topBar.children[1]).toBe(search);
  expect(classes(topBar)).toEqual(
    expect.arrayContaining(["grid", "grid-cols-[1fr_auto_1fr]", "md:grid-cols-[minmax(7.5rem,1fr)_minmax(0,30rem)_minmax(7.5rem,1fr)]"]),
  );
  expect(classes(search)).toEqual(expect.arrayContaining(["h-7", "md:w-full", "max-md:w-7"]));
  expect(classes(within(search).getByText("Search or jump to…"))).toContain("max-md:sr-only");
  expect(classes(within(search).getByText("⌘K"))).toContain("max-md:hidden");

  const menu = screen.getByRole("status", { name: "Command menu" });
  expect(menu.textContent).toBe("closed");
  fireEvent.click(search);
  expect(menu.textContent).toBe("open");
});

test("at its end, on one 28px line: Live, the bell with its unread count, then the avatar, which opens the user menu", async () => {
  const topBar = await renderShell();
  const end = topBar.lastElementChild as HTMLElement;
  expect(end.hasAttribute("data-top-bar-end")).toBe(true);
  expect(classes(end)).toEqual(expect.arrayContaining(["flex", "items-center", "justify-end"]));

  const live = within(end).getByRole("status");
  const bell = await within(end).findByRole("button", { name: "Notifications, 2 unread" });
  const avatar = within(end).getByRole("button", { name: "Ada Lovelace" });
  // In this order, the avatar last, at the bar's inset from the window's edge.
  const order = [live, bell, avatar].map((element) => [...end.querySelectorAll("*")].indexOf(element));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(end.lastElementChild).toBe(avatar);

  // The bell keeps its count; both are 28px.
  expect(bell.textContent).toBe("2");
  expect(classes(bell)).toContain("size-7");
  // The avatar is the 28px button itself, round, with the user's initial.
  expect(classes(avatar)).toEqual(expect.arrayContaining(["size-7", "rounded-full", "focus-visible:ring-2"]));
  expect(avatar.textContent).toBe("A");

  await act(async () => fireEvent.click(avatar));
  expect(screen.getByRole("menuitem", { name: /Keyboard shortcuts/ })).toBeDefined();
  expect(screen.getByRole("menuitem", { name: "Log out" })).toBeDefined();
  expect(screen.getByText("ada@example.com")).toBeDefined();
});

test("outside a team: the search and the avatar, no Live and no bell", async () => {
  const topBar = await renderShell({});
  expect(within(topBar).getByRole("button", { name: "Search or jump to…" })).toBeDefined();
  expect(within(topBar).queryByRole("status")).toBeNull();
  expect(within(topBar).queryByRole("button", { name: /Notifications/ })).toBeNull();
  expect(within(topBar.lastElementChild as HTMLElement).getAllByRole("button").map((button) => button.textContent)).toEqual([
    "A",
  ]);
});

test("below 1024px the menu button is at its start, first in its tab order, and opens the sidebar as a sheet", async () => {
  const topBar = await renderShell();
  const menu = within(topBar).getByRole("button", { name: "Open navigation" });
  expect(topBar.firstElementChild!.contains(menu)).toBe(true);
  expect(classes(menu)).toContain("lg:hidden");
  // Reachable by keyboard once hydrated: the top bar's first control.
  expect(menu.hasAttribute("disabled")).toBe(false);
  expect(menu.tabIndex).toBe(0);
  expect(topBar.querySelector("button, a[href], input, [tabindex]")).toBe(menu);

  menu.focus();
  fireEvent.click(menu);
  expect(screen.getByRole("complementary", { name: "Sidebar" }).getAttribute("data-sheet")).toBe("open");
  expect(menu.getAttribute("aria-expanded")).toBe("true");
});
