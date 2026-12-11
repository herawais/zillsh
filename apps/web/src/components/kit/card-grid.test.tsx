import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { CardGrid } from "./card-grid";

afterEach(cleanup);

const rows = [
  { id: "a", name: "shop" },
  { id: "b", name: "staging" },
  { id: "c", name: "demo" },
];

test("a card per row in a named list, two to a row from lg, as the page's primary list", () => {
  render(
    <CardGrid
      label="Instances"
      rows={rows}
      rowKey={(row) => row.id}
      card={(row) => <article aria-label={row.name}>{row.name}</article>}
      empty="No instances yet."
    />,
  );
  const list = screen.getByRole("list", { name: "Instances" });
  expect(list.getAttribute("data-list")).toBe("primary");
  expect(list.hasAttribute("data-card-grid")).toBe(true);
  expect(list.className).toContain("lg:grid-cols-2");
  expect(list.className).not.toMatch(/max-w/);
  const cards = screen.getAllByRole("listitem");
  expect(cards.map((card) => card.textContent)).toEqual(["shop", "staging", "demo"]);
  expect(cards.every((card) => card.hasAttribute("data-card"))).toBe(true);
});

test("a primary grid's empty, loading and error states are a band like a list's; a secondary one's a box", () => {
  const props = { label: "Instances", rowKey: (row: (typeof rows)[number]) => row.id, card: () => null };
  const { rerender } = render(<CardGrid {...props} rows={[]} empty="No instances yet." />);
  const state = () => document.querySelector("[data-card-grid]")!;
  expect(state().textContent).toBe("No instances yet.");
  expect(state().className).toContain("-mx-(--inset)");
  expect(state().getAttribute("data-list")).toBe("primary");

  rerender(<CardGrid {...props} rows={[]} empty="No instances yet." state="loading" />);
  expect(screen.getByRole("status").textContent).toBe("Loading…");
  rerender(<CardGrid {...props} rows={rows} empty="No instances yet." state="error" />);
  expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
  expect(screen.queryByRole("listitem")).toBeNull();
});
