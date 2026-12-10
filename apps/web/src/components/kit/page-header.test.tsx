import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PageHeader } from "./page-header";
import { StatusPill } from "./status-pill";

afterEach(cleanup);

test("PageHeader: breadcrumb, title, pills and meta on the left; secondary, primary, then the menu on the right", async () => {
  const updateNow = vi.fn();
  render(
    <PageHeader
      breadcrumb={[{ label: "Ops", href: "/teams/t1" }, { label: "Instances", href: "/teams/t1/instances" }, { label: "shop" }]}
      title="shop"
      pills={<StatusPill status="Running" />}
      meta="https://shop.zill.test"
      actions={{
        primary: { label: "Open Odoo", href: "https://shop.zill.test" },
        secondary: [{ label: "Update now", onClick: updateNow }],
        menu: [
          { label: "Remove instance…", destructive: true, onClick: () => {} },
          { label: "Back up now", onClick: () => {} },
        ],
      }}
    />,
  );

  const header = document.querySelector("[data-page-header]")!;
  expect(screen.getByRole("heading", { level: 1, name: "shop" })).toBeDefined();
  const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
  expect(crumbs.textContent).toBe("Ops/Instances/shop");
  expect(screen.getByRole("link", { name: "Instances" }).getAttribute("href")).toBe("/teams/t1/instances");
  expect(header.textContent).toContain("Running");
  expect(header.textContent).toContain("https://shop.zill.test");

  // Actions in a fixed order: secondary, the one primary, then "⋯".
  const actions = Array.from(header.querySelectorAll("[data-page-actions] > *")).map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  );
  expect(actions).toEqual(["Update now", "Open Odoo", "More actions"]);
  const primary = header.querySelectorAll("[data-primary-action]");
  expect(primary).toHaveLength(1);
  expect(primary[0].textContent).toBe("Open Odoo");
  expect(primary[0].getAttribute("href")).toBe("https://shop.zill.test");
  expect(primary[0].getAttribute("target")).toBe("_blank");

  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  expect(updateNow).toHaveBeenCalledOnce();

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Back up now",
    "Remove instance…",
  ]);
});

test("PageHeader without actions renders no action area", () => {
  render(<PageHeader breadcrumb={[{ label: "Ops" }]} title="Servers" />);
  expect(document.querySelector("[data-page-actions]")).toBeNull();
  expect(document.querySelectorAll("[data-page-header]")).toHaveLength(1);
});
