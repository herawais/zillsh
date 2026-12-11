import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DataList } from "./data-list";
import { ListHeading } from "./list-heading";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Server = { id: string; name: string; host: string };
const rows: Server[] = [
  { id: "s1", name: "web-1", host: "203.0.113.10" },
  { id: "s2", name: "web-2", host: "203.0.113.11" },
];
const columns = [
  { header: "Name", cell: (row: Server) => row.name },
  { header: "Host", cell: (row: Server) => row.host, align: "end" as const },
];

test("DataList links each row to its record and puts its actions in a ⋯ at the end", async () => {
  const remove = vi.fn();
  render(
    <DataList
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      rowLabel={(row) => row.name}
      rowHref={(row) => `/servers/${row.id}`}
      rowMenu={(row) => [{ label: `Delete ${row.name}…`, destructive: true, onClick: remove }]}
      empty="No servers yet."
    />,
  );

  expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Name", "Host", "Actions"]);
  expect(screen.getByRole("link", { name: "web-1" }).getAttribute("href")).toBe("/servers/s1");

  // Clicking anywhere on the row opens it.
  fireEvent.click(screen.getByRole("cell", { name: "203.0.113.11" }));
  expect(push).toHaveBeenCalledWith("/servers/s2");

  // Its menu does not.
  push.mockClear();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Actions for web-1" })));
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Delete web-1…" })));
  expect(remove).toHaveBeenCalledOnce();
  expect(push).not.toHaveBeenCalled();
});

test("DataList shows empty, loading and error states in its own area", () => {
  const { rerender } = render(<DataList columns={columns} rows={[]} empty="No servers yet." />);
  // Inside the list's own card, the page's primary list unless it says otherwise.
  expect(screen.getByText("No servers yet.").closest('[data-list="primary"]')).not.toBeNull();
  expect(screen.queryByRole("table")).toBeNull();

  rerender(<DataList columns={columns} rows={rows} empty="No servers yet." state="loading" />);
  expect(screen.getByRole("status").textContent).toBe("Loading…");

  rerender(<DataList columns={columns} rows={rows} empty="No servers yet." state="error" />);
  expect(screen.getByRole("alert").textContent).toMatch(/could not be loaded/);

  // Without rowHref or rowMenu, rows are plain and there is no actions column.
  rerender(<DataList columns={columns} rows={rows} empty="No servers yet." />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getAllByRole("columnheader")).toHaveLength(2);
});

test("a secondary list sits under a heading with its count, marked secondary", () => {
  render(
    <>
      <ListHeading title="Invites" count={rows.length} description="Each link works once." />
      <DataList kind="secondary" columns={columns} rows={rows} empty="No pending invites." />
    </>,
  );
  const heading = screen.getByRole("heading", { name: "Invites" });
  expect(heading.parentElement?.textContent).toBe("Invites2");
  expect(screen.getByRole("table").closest('[data-list="secondary"]')).not.toBeNull();
  expect(screen.queryByRole("link", { name: /View all/ })).toBeNull();
});

test("ListHeading links to the full list with View all, at the right of its count", () => {
  render(<ListHeading title="Servers" count={31} more={{ href: "/teams/t1/servers", name: "View every server" }} />);
  const link = screen.getByRole("link", { name: "View every server" });
  expect(link.getAttribute("href")).toBe("/teams/t1/servers");
  expect(link.textContent).toBe("View all");
  expect(link.previousElementSibling?.textContent).toBe("31");
});

test("DataList runs edge to edge with no box: a 32px header on Rail, 36px rows, its first and last cells inset", () => {
  const { rerender } = render(
    <DataList
      columns={columns}
      rows={rows}
      rowLabel={(row) => row.name}
      rowMenu={() => [{ label: "Edit", onClick: () => {} }]}
      empty="No servers yet."
    />,
  );
  const list = document.querySelector("[data-list]")!;
  expect([...list.classList]).toEqual(expect.arrayContaining(["-mx-(--inset)", "border-b", "overflow-x-auto"]));
  expect([...list.classList].filter((name) => /rounded|shadow|bg-card/.test(name))).toEqual([]);
  expect(screen.getAllByRole("row")[0].className).toContain("bg-rail");
  const headers = screen.getAllByRole("columnheader");
  for (const header of headers) expect(header.className).toContain("first:pl-(--inset)");
  expect(headers[0].className).toContain("h-8");
  // 36px rows, whose cells never wrap: a wide list scrolls sideways inside itself.
  for (const cell of screen.getAllByRole("cell")) expect(cell.className).toEqual(expect.stringContaining("h-9"));
  for (const cell of screen.getAllByRole("cell")) expect(cell.className).toEqual(expect.stringContaining("whitespace-nowrap"));
  // A row's own "⋯" hides until the row is hovered or focused (globals.css), on rows marked for it.
  const menu = screen.getByRole("button", { name: "Actions for web-1" });
  expect(menu.closest("[data-row-menu]")).not.toBeNull();
  expect(menu.closest("[data-row]")).not.toBeNull();

  // Empty: a centered 120px block inside the list, with one line.
  rerender(<DataList columns={columns} rows={[]} empty="No servers yet." />);
  const empty = screen.getByText("No servers yet.");
  expect(empty.className).toEqual(expect.stringContaining("min-h-30"));
  expect(empty.className).toEqual(expect.stringContaining("justify-center"));
});
