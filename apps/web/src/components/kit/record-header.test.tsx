import { cleanup, render, screen, within } from "@testing-library/react";
import { Globe, Layers } from "lucide-react";
import { afterEach, expect, test, vi } from "vitest";
import { RecordHeader } from "./record-header";
import { StatusPill } from "./status-pill";

vi.mock("next/navigation", () => ({ usePathname: () => "/teams/t1/instances/k3x9m2pa/logs" }));

afterEach(cleanup);

test("the name at Title with its pills, the properties line, then the tabs", () => {
  render(
    <RecordHeader
      title="shop"
      pills={<StatusPill status="Running" />}
      properties={[
        { icon: Globe, label: "Address", value: <a href="https://shop.example.com">shop.example.com</a> },
        { icon: Layers, label: "Version", value: "Odoo 17.0" },
      ]}
      tabs={[
        { label: "Overview", href: "/teams/t1/instances/k3x9m2pa" },
        { label: "Logs", href: "/teams/t1/instances/k3x9m2pa/logs" },
      ]}
    />,
  );
  const header = document.querySelector("[data-record-header]") as HTMLElement;
  // A band under the page bar, edge to edge, with a Line under it.
  expect(header.className).toEqual(expect.stringContaining("-mx-(--inset)"));
  expect(header.className).toEqual(expect.stringContaining("border-b"));

  const title = screen.getByRole("heading", { level: 1, name: "shop" });
  expect(title.className).toContain("text-title");
  expect(title.parentElement!.textContent).toBe("shopRunning");

  // Properties: an icon and a value each, named for screen readers and on hover, in Small, Ink 2.
  const properties = screen.getByLabelText("Properties");
  expect(properties.className).toEqual(expect.stringContaining("text-xs text-muted-foreground"));
  expect(properties.className).toContain("gap-x-4");
  const terms = within(properties).getAllByRole("term").map((term) => term.textContent);
  const values = within(properties).getAllByRole("definition").map((value) => value.textContent);
  expect(terms).toEqual(["Address", "Version"]);
  expect(values).toEqual(["shop.example.com", "Odoo 17.0"]);
  expect([...properties.children].map((item) => item.getAttribute("title"))).toEqual(["Address", "Version"]);
  expect(properties.textContent).not.toContain("·");

  const tabs = within(header).getByRole("navigation", { name: "Sections" });
  expect(within(tabs).getByRole("link", { name: "Logs" }).getAttribute("aria-current")).toBe("page");
});

test("without tabs or properties, the name and pills alone", () => {
  render(<RecordHeader title="web-1" />);
  const header = document.querySelector("[data-record-header]") as HTMLElement;
  expect(header.getAttribute("data-tabs")).toBe("false");
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.queryByLabelText("Properties")).toBeNull();
});
