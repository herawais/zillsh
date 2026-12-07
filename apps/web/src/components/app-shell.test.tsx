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
    <AppShell
      teamNav={<nav>team nav</nav>}
      notifications={<button>Notifications</button>}
      userMenu={<button>Ada Admin</button>}
    >
      <p>page content</p>
    </AppShell>,
  );

  expect(screen.getByText("Zill")).toBeDefined();
  expect(screen.getByText("team nav")).toBeDefined();
  expect(screen.getByRole("button", { name: "Toggle theme" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Ada Admin" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Notifications" })).toBeDefined();
  expect(screen.getByText("page content")).toBeDefined();
});
