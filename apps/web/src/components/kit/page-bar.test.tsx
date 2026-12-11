import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PageBar } from "./page-bar";
import { CommandsProvider, useCurrentPageActions } from "./commands";

vi.mock("next/navigation", () => ({ usePathname: () => "/teams/t1/instances" }));

afterEach(cleanup);

const bar = () => document.querySelector("[data-page-bar]") as HTMLElement;

test("a 44px sticky band: the breadcrumb on the left, its last crumb the page's heading", () => {
  render(<PageBar breadcrumb={[{ label: "Instances" }]} />);
  // Sticky directly under the 44px top bar.
  expect(bar().className).toEqual(expect.stringContaining("sticky top-11"));
  expect(bar().className).toEqual(expect.stringContaining("h-11"));
  expect(bar().className).toEqual(expect.stringContaining("border-b"));
  // Edge to edge in the content, its content on the page's left and right lines.
  expect(bar().className).toEqual(expect.stringContaining("-mx-(--inset)"));
  expect(bar().className).toEqual(expect.stringContaining("px-(--inset)"));

  const heading = screen.getByRole("heading", { level: 1, name: "Instances" });
  expect(heading.getAttribute("aria-current")).toBe("page");
  expect(heading.className).toEqual(expect.stringContaining("text-emphasis font-semibold"));
  expect(bar().querySelector("[data-page-actions]")).toBeNull();
});

test("crumbs down to the page, the earlier ones links in Ink 2 split by a quiet slash; a record's last crumb is not a heading", () => {
  render(<PageBar breadcrumb={[{ label: "Servers", href: "/teams/t1/servers" }, { label: "web-1" }]} heading={false} />);
  const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
  expect(crumbs.textContent).toBe("Servers/web-1");
  const servers = within(crumbs).getByRole("link", { name: "Servers" });
  expect(servers.getAttribute("href")).toBe("/teams/t1/servers");
  expect(servers.className).toContain("text-muted-foreground");
  // The slash is decoration.
  expect(within(crumbs).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Servers", "web-1"]);
  expect(screen.queryByRole("heading")).toBeNull();
  expect(within(crumbs).getByText("web-1").getAttribute("aria-current")).toBe("page");
});

test("the actions at the right end: the page's control, the secondary ones, the one primary, then ⋯", async () => {
  const restart = vi.fn();
  render(
    <PageBar
      breadcrumb={[{ label: "Instances" }]}
      controls={<div role="group" aria-label="View" />}
      actions={{
        primary: { label: "New instance", href: "/teams/t1/instances/new" },
        secondary: [{ label: "Import", onClick: vi.fn() }],
        menu: [
          { label: "Remove all…", destructive: true, onClick: vi.fn() },
          { label: "Restart", onClick: restart },
        ],
      }}
    />,
  );
  const actions = bar().querySelector("[data-page-actions]")!;
  expect(
    [...actions.children].map((node) => node.getAttribute("aria-label") ?? node.textContent),
  ).toEqual(["View", "Import", "New instance", "More actions"]);
  const primary = actions.querySelector("[data-primary-action]")!;
  expect(primary.textContent).toBe("New instance");
  expect(primary.getAttribute("href")).toBe("/teams/t1/instances/new");
  // 28px buttons, no arrows on them.
  expect(within(actions as HTMLElement).getByRole("button", { name: "Import" }).className).toContain("h-7");
  expect(actions.textContent).not.toContain("→");

  // Destructive items go last in the menu.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Restart", "Remove all…"]);
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Restart" })));
  expect(restart).toHaveBeenCalledOnce();
});

test("an action to another site opens in a new tab, with an arrow out", () => {
  render(<PageBar breadcrumb={[{ label: "shop" }]} actions={{ primary: { label: "Open Odoo", href: "https://shop.example.com" } }} />);
  const link = screen.getByRole("link", { name: "Open Odoo" });
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noreferrer");
  expect(link.querySelector("svg")).not.toBeNull();
});

test("its actions are the page's actions in the command menu, in the bar's order, destructive last", () => {
  function Offered() {
    return <output aria-label="Offered">{useCurrentPageActions().map((action) => action.label).join(", ")}</output>;
  }
  render(
    <CommandsProvider>
      <PageBar
        breadcrumb={[{ label: "Instances" }]}
        actions={{
          secondary: [{ label: "Update now", onClick: () => {} }],
          primary: { label: "New instance", href: "/teams/t1/instances/new", shortcut: "C" },
          menu: [
            { label: "Remove…", destructive: true, onClick: () => {} },
            { label: "Restart", onClick: () => {} },
          ],
        }}
      />
      <Offered />
    </CommandsProvider>,
  );
  expect(screen.getByRole("status", { name: "Offered" }).textContent).toBe("Update now, New instance, Restart, Remove…");
  // Its shortcut, for assistive technology; the key itself is the shortcuts' (kit/shortcuts.tsx).
  expect(screen.getByRole("link", { name: "New instance" }).getAttribute("aria-keyshortcuts")).toBe("C");
});
