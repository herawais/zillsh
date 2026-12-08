import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PageHeader } from "./page-header";
import { StatusPill } from "./status-pill";

afterEach(cleanup);

test("PageHeader: breadcrumb, title, pills and meta on the left; secondary, primary, then the menu on the right", async () => {
  const deploy = vi.fn();
  render(
    <PageHeader
      breadcrumb={[{ label: "Projects", href: "/teams/t1/projects" }, { label: "acme" }, { label: "main" }]}
      title="main"
      pills={<StatusPill status="Running" />}
      meta="https://main-acme.zill.test"
      actions={{
        primary: { label: "Open Odoo", href: "https://main-acme.zill.test" },
        secondary: [{ label: "Deploy", onClick: deploy }],
        menu: [
          { label: "Remove branch…", destructive: true, onClick: () => {} },
          { label: "Back up now", onClick: () => {} },
        ],
      }}
    />,
  );

  const header = document.querySelector("[data-page-header]")!;
  expect(screen.getByRole("heading", { level: 1, name: "main" })).toBeDefined();
  const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
  expect(crumbs.textContent).toBe("Projects/acme/main");
  expect(screen.getByRole("link", { name: "Projects" }).getAttribute("href")).toBe("/teams/t1/projects");
  expect(header.textContent).toContain("Running");
  expect(header.textContent).toContain("https://main-acme.zill.test");

  // Actions in a fixed order: secondary, the one primary, then "⋯".
  const actions = Array.from(header.querySelectorAll("[data-page-actions] > *")).map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  );
  expect(actions).toEqual(["Deploy", "Open Odoo", "More actions"]);
  const primary = header.querySelectorAll("[data-primary-action]");
  expect(primary).toHaveLength(1);
  expect(primary[0].textContent).toBe("Open Odoo");
  expect(primary[0].getAttribute("href")).toBe("https://main-acme.zill.test");
  expect(primary[0].getAttribute("target")).toBe("_blank");

  fireEvent.click(screen.getByRole("button", { name: "Deploy" }));
  expect(deploy).toHaveBeenCalledOnce();

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Back up now",
    "Remove branch…",
  ]);
});

test("PageHeader without actions renders no action area", () => {
  render(<PageHeader breadcrumb={[{ label: "Ops" }]} title="Servers" />);
  expect(document.querySelector("[data-page-actions]")).toBeNull();
  expect(document.querySelectorAll("[data-page-header]")).toHaveLength(1);
});
