import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { ListToolbar } from "./list-toolbar";

afterEach(cleanup);

function Toolbar() {
  const [value, setValue] = useState("");
  return (
    <>
      <input aria-label="Elsewhere" />
      <ListToolbar
        search={{ placeholder: "Search servers", value, onChange: setValue }}
        filters={<button type="button">Status: All</button>}
        count="3 servers"
      />
    </>
  );
}

test('ListToolbar focuses search on "/" but not while typing in an input', () => {
  render(<Toolbar />);
  const search = screen.getByRole("searchbox", { name: "Search servers" });
  expect(document.activeElement).not.toBe(search);

  // From the page itself, "/" moves to the search and is not typed into it.
  fireEvent.keyDown(document.body, { key: "/" });
  expect(document.activeElement).toBe(search);
  expect((search as HTMLInputElement).value).toBe("");

  // While typing in another field, "/" is just a character.
  const elsewhere = screen.getByRole("textbox", { name: "Elsewhere" });
  elsewhere.focus();
  const event = fireEvent.keyDown(elsewhere, { key: "/" });
  expect(event).toBe(true); // not prevented
  expect(document.activeElement).toBe(elsewhere);
});

test("ListToolbar puts the search first, then filters, then the count", () => {
  render(<Toolbar />);
  const toolbar = document.querySelector("[data-list-toolbar]")!;
  const focusable = toolbar.querySelectorAll("input, button");
  expect(focusable[0]).toBe(screen.getByRole("searchbox", { name: "Search servers" }));
  expect(toolbar.textContent).toMatch(/Status: All.*3 servers$/);

  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "web" } });
  expect(screen.getByRole("searchbox")).toHaveProperty("value", "web");
});
