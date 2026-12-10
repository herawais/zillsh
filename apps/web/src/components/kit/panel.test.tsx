import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Panel } from "./panel";

afterEach(cleanup);

test("a titled card: its count beside the title, its action at the right, its content below", () => {
  render(
    <Panel title="Needs attention" count={3} action={<a href="/all">View all</a>}>
      <p>Rows</p>
    </Panel>,
  );
  const panel = screen.getByRole("region", { name: "Needs attention" });
  expect(panel.hasAttribute("data-panel")).toBe(true);
  expect(panel.hasAttribute("aria-busy")).toBe(false);
  expect(within(panel).getByRole("heading", { level: 2 }).textContent).toBe("Needs attention");
  expect(panel.textContent).toBe("Needs attention3View allRows");
  expect(within(panel).getByRole("link", { name: "View all" }).parentElement!.className).toContain("ml-auto");
});

test("busy while its content loads, and no count until it has one", () => {
  render(
    <Panel title="Recent activity" busy>
      <p>Loading</p>
    </Panel>,
  );
  const panel = screen.getByRole("region", { name: "Recent activity" });
  expect(panel.getAttribute("aria-busy")).toBe("true");
  expect(panel.textContent).toBe("Recent activityLoading");
});
