import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { FormSection } from "./form-section";

afterEach(cleanup);

const classes = (element: Element) => [...element.classList];

test("FormSection is a titled region with its description", () => {
  render(
    <FormSection title="Domain and certificates" description="Where instances answer.">
      <input aria-label="Base domain" />
    </FormSection>,
  );
  const section = screen.getByRole("region", { name: "Domain and certificates" });
  expect(section.textContent).toContain("Where instances answer.");
  expect(screen.getByRole("textbox", { name: "Base domain" })).toBeDefined();
});

test("FormSection: from lg, the title on the left third and the fields across the right two, without a panel", () => {
  render(
    <FormSection title="Team" description="Its name.">
      <input aria-label="Team name" />
    </FormSection>,
  );
  const section = screen.getByRole("region", { name: "Team" });
  const grid = section.firstElementChild!;
  const [heading, panel] = [...grid.children];

  // Three columns from lg (in a section at least 768px wide); one column, stacked, below it.
  expect(classes(grid)).toContain("grid");
  expect(classes(grid)).toContain("lg:@3xl:grid-cols-3");
  expect(classes(grid).filter((name) => /^grid-cols-/.test(name))).toEqual([]);
  expect(classes(section)).toContain("@container");

  // The title and description first, then the panel across two columns, with the fields in it.
  expect(heading.matches("[data-form-section-heading]")).toBe(true);
  expect(heading.querySelector("h2")?.textContent).toBe("Team");
  expect(heading.textContent).toContain("Its name.");
  expect(panel.matches("[data-form-panel]")).toBe(true);
  expect(classes(panel)).toContain("lg:@3xl:col-span-2");
  expect(classes(panel).filter((name) => /^(rounded|border|bg-|shadow|p-|px-|py-)/.test(name))).toEqual([]);
  // A band: edge to edge in the content, its content inset, 24px above and below.
  expect(classes(section)).toEqual(expect.arrayContaining(["-mx-(--inset)", "px-(--inset)", "py-6"]));
  expect(classes(heading.querySelector("h2")!)).toContain("text-emphasis");
  expect(panel.contains(screen.getByRole("textbox", { name: "Team name" }))).toBe(true);

  // Nothing narrows it: it is as wide as the page.
  expect([section, ...section.querySelectorAll("*")].flatMap(classes).filter((name) => name.includes("max-w"))).toEqual(
    [],
  );
});

test("FormSection: a section that follows another starts with a rule", () => {
  render(
    <div>
      <FormSection title="General">
        <p>shop</p>
      </FormSection>
      <form>
        <p role="alert">Saved.</p>
        <FormSection title="First">
          <input aria-label="One" />
        </FormSection>
        <FormSection title="Second">
          <input aria-label="Two" />
        </FormSection>
      </form>
    </div>,
  );
  const general = screen.getByRole("region", { name: "General" });
  const first = screen.getByRole("region", { name: "First" });
  const second = screen.getByRole("region", { name: "Second" });
  // The rule's selectors, as Tailwind writes them for its variants: a section after
  // another in the same parent, or in a form after one. jsdom applies no stylesheet.
  const rules = { sibling: "[data-form-section] ~ *", form: "[data-form-section] ~ form > *" };
  for (const section of [general, first, second]) {
    expect(classes(section)).toEqual(
      expect.arrayContaining(["[[data-form-section]~&]:border-t", "[[data-form-section]~form>&]:border-t"]),
    );
  }
  const ruled = (section: Element) => section.matches(rules.sibling) || section.matches(rules.form);
  expect(ruled(general)).toBe(false); // the first section has none, whatever comes before it
  expect(ruled(first)).toBe(true); // first in its form, after the General section
  expect(ruled(second)).toBe(true); // after First, beyond the alert
});

test("FormSection: a section after a form that holds one starts with a rule, as on the instance's Settings tab", () => {
  render(
    <div>
      <form>
        <FormSection title="General">
          <input aria-label="Domain" />
        </FormSection>
      </form>
      <form>
        <FormSection title="Odoo configuration">
          <p>odoo.conf</p>
        </FormSection>
      </form>
    </div>,
  );
  const general = screen.getByRole("region", { name: "General" });
  const odoo = screen.getByRole("region", { name: "Odoo configuration" });
  expect(classes(odoo)).toContain("[form:has([data-form-section])~form>&]:border-t");
  const rule = "form:has([data-form-section]) ~ form > *";
  expect(general.matches(rule)).toBe(false);
  expect(odoo.matches(rule)).toBe(true);
});

test("FormSection wide: the title above, and the panel across the full width, for a side-by-side diff", () => {
  render(
    <FormSection title="Odoo configuration" description="Review your change." wide>
      <p>The diff</p>
    </FormSection>,
  );
  const section = screen.getByRole("region", { name: "Odoo configuration" });
  expect(section.hasAttribute("data-form-section-wide")).toBe(true);
  const grid = section.firstElementChild!;
  const [heading, panel] = [...grid.children];
  expect(classes(grid).filter((name) => name.includes("grid-cols"))).toEqual([]);
  expect(heading.matches("[data-form-section-heading]")).toBe(true);
  expect(panel.matches("[data-form-panel]")).toBe(true);
  expect(classes(panel).filter((name) => name.includes("col-span"))).toEqual([]);
  expect(panel.textContent).toBe("The diff");
});
