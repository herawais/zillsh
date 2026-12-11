import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { moveKey, SortableList } from "./sortable-list";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Row = { id: string; name: string; kind: "addons" | "enterprise" };

const rows: Row[] = [
  { id: "a", name: "acme/addons" },
  { id: "b", name: "acme/extra" },
  { id: "c", name: "oca/web" },
  { id: "e", name: "odoo/enterprise" },
].map((row) => ({ ...row, kind: row.id === "e" ? "enterprise" : "addons" }));

function renderList(onReorder?: (keys: string[]) => void, menu = false) {
  return render(
    <SortableList
      label="Repositories"
      columns={[{ header: "Name", cell: (row: Row) => row.name }]}
      rows={rows}
      rowKey={(row) => row.id}
      rowLabel={(row) => row.name}
      movable={(row) => row.kind === "addons"}
      onReorder={onReorder}
      rowMenu={menu ? (row) => [{ label: `Edit ${row.name}` }] : undefined}
      empty="No repositories yet."
    />,
  );
}

const names = () =>
  within(screen.getByRole("table", { name: "Repositories" }))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent);

test("moveKey moves one key and keeps the others in order", () => {
  expect(moveKey(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
  expect(moveKey(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
  expect(moveKey(["a", "b", "c"], "b", 9)).toEqual(["a", "c", "b"]);
  expect(moveKey(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
});

test("the keyboard: Space picks a row up, arrows move it, Enter drops it, once, with the new order", async () => {
  const onReorder = vi.fn();
  renderList(onReorder);
  expect(names()).toEqual(["acme/addons", "acme/extra", "oca/web", "odoo/enterprise"]);

  const handle = screen.getByRole("button", { name: "Move acme/addons" });
  await act(async () => fireEvent.keyDown(handle, { key: " " }));
  expect(screen.getByText(/Picked up acme\/addons, position 1 of 3/)).toBeDefined();
  await act(async () => fireEvent.keyDown(handle, { key: "ArrowDown" }));
  await act(async () => fireEvent.keyDown(handle, { key: "ArrowDown" }));
  await act(async () => fireEvent.keyDown(handle, { key: "ArrowDown" })); // already last of the movable rows
  expect(names()).toEqual(["acme/extra", "oca/web", "acme/addons", "odoo/enterprise"]);
  expect(screen.getByText("acme/addons moved to position 3 of 3.")).toBeDefined();
  expect(onReorder).not.toHaveBeenCalled();

  await act(async () => fireEvent.keyDown(handle, { key: "Enter" }));
  expect(onReorder).toHaveBeenCalledOnce();
  expect(onReorder).toHaveBeenCalledWith(["b", "c", "a"]);
  expect(screen.getByText("acme/addons dropped at position 3 of 3.")).toBeDefined();
  // The parent decides: until it passes the new order, the list shows its rows as given.
  expect(names()).toEqual(["acme/addons", "acme/extra", "oca/web", "odoo/enterprise"]);
});

test("Escape puts the row back, and dropping it where it was changes nothing", async () => {
  const onReorder = vi.fn();
  renderList(onReorder);
  const handle = screen.getByRole("button", { name: "Move oca/web" });

  await act(async () => fireEvent.keyDown(handle, { key: "Enter" }));
  await act(async () => fireEvent.keyDown(handle, { key: "ArrowUp" }));
  expect(names()[1]).toBe("oca/web");
  await act(async () => fireEvent.keyDown(handle, { key: "Escape" }));
  expect(names()).toEqual(["acme/addons", "acme/extra", "oca/web", "odoo/enterprise"]);
  expect(screen.getByText("Cancelled. oca/web stays at position 3 of 3.")).toBeDefined();

  await act(async () => fireEvent.keyDown(handle, { key: " " }));
  await act(async () => fireEvent.keyDown(handle, { key: " " }));
  expect(onReorder).not.toHaveBeenCalled();
});

test("the pointer: dragging a handle below another row's middle drops it there", async () => {
  const onReorder = vi.fn();
  renderList(onReorder);
  // jsdom lays nothing out: rows 40px tall, one under the other, the header above.
  const tops = new Map([
    ["acme/addons", 40],
    ["acme/extra", 80],
    ["oca/web", 120],
    ["odoo/enterprise", 160],
  ]);
  vi.spyOn(HTMLTableRowElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const top = tops.get(this.textContent ?? "") ?? 0;
    return { top, height: 40, bottom: top + 40, left: 0, right: 800, width: 800, x: 0, y: top } as DOMRect;
  });

  const handle = screen.getByRole("button", { name: "Move acme/addons" });
  await act(async () => fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 60 }));
  await act(async () => fireEvent.pointerMove(handle, { pointerId: 1, clientY: 105 })); // past acme/extra's middle
  expect(names()).toEqual(["acme/extra", "acme/addons", "oca/web", "odoo/enterprise"]);
  await act(async () => fireEvent.pointerUp(handle, { pointerId: 1, clientY: 105 }));
  expect(onReorder).toHaveBeenCalledWith(["b", "a", "c"]);
});

test("rows that can't move stay last without a handle; without onReorder nothing has one", () => {
  const { unmount } = renderList(vi.fn(), true);
  expect(screen.getAllByRole("button", { name: /^Move / }).map((button) => button.getAttribute("aria-label"))).toEqual([
    "Move acme/addons",
    "Move acme/extra",
    "Move oca/web",
  ]);
  expect(screen.getByRole("button", { name: "Actions for odoo/enterprise" })).toBeDefined();
  expect(document.querySelector("[data-list]")!.getAttribute("data-list")).toBe("secondary");
  // No cell wraps, so every row stays one 36px line, as in a DataList.
  // Each row's first cell is its handle's.
  const cells = [...document.querySelectorAll("tbody tr")].flatMap((row) => [...row.children].slice(1));
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) expect(cell.className).toEqual(expect.stringContaining("whitespace-nowrap"));
  unmount();

  renderList(undefined);
  expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
  expect(screen.queryByRole("columnheader", { name: "Order" })).toBeNull();
  expect(names()).toEqual(["acme/addons", "acme/extra", "oca/web", "odoo/enterprise"]);
});
