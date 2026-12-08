import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ActionsMenu } from "./actions-menu";

afterEach(cleanup);

async function open(label: string) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: label })));
}

test("ActionsMenu puts destructive items last, after a separator", async () => {
  const remove = vi.fn();
  render(
    <ActionsMenu
      label="More actions"
      items={[
        { label: "Remove branch…", destructive: true, onClick: remove },
        { label: "Back up now", onClick: () => {} },
        { label: "Settings", href: "/teams/t1/settings/general" },
      ]}
    />,
  );
  await open("More actions");

  const menu = screen.getByRole("menu");
  const entries = Array.from(menu.querySelectorAll('[role="menuitem"], [role="separator"]')).map(
    (node) => (node.getAttribute("role") === "separator" ? "---" : node.textContent),
  );
  expect(entries).toEqual(["Back up now", "Settings", "---", "Remove branch…"]);

  const destructive = screen.getByRole("menuitem", { name: "Remove branch…" });
  expect(destructive.hasAttribute("data-destructive")).toBe(true);
  expect(screen.getByRole("menuitem", { name: "Back up now" }).hasAttribute("data-destructive")).toBe(false);
  expect(screen.getByRole("menuitem", { name: "Settings" }).getAttribute("href")).toBe(
    "/teams/t1/settings/general",
  );

  await act(async () => fireEvent.click(destructive));
  expect(remove).toHaveBeenCalledOnce();
});

test("ActionsMenu without destructive items has no separator, and none without items at all", async () => {
  const { unmount } = render(<ActionsMenu label="Actions for web-1" items={[{ label: "Open", href: "/x" }]} />);
  await open("Actions for web-1");
  expect(screen.queryByRole("separator")).toBeNull();
  unmount();

  render(<ActionsMenu label="Actions for web-2" items={[]} />);
  expect(screen.queryByRole("button", { name: "Actions for web-2" })).toBeNull();
});
