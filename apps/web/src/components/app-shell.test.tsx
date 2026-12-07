import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { AppShell } from "./app-shell";

// jsdom has no matchMedia; the sidebar uses it to detect mobile screens.
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
})) as unknown as typeof window.matchMedia;

test("renders the shell around the page", () => {
  render(
    <AppShell userMenu={<button>Ada Admin</button>}>
      <p>page content</p>
    </AppShell>,
  );

  expect(screen.getByText("Zill")).toBeDefined();
  for (const name of ["Projects", "Servers", "Settings"]) {
    expect(screen.getByRole("button", { name })).toBeDefined();
  }
  expect(screen.getByRole("button", { name: "Toggle theme" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Ada Admin" })).toBeDefined();
  expect(screen.getByText("page content")).toBeDefined();
});
