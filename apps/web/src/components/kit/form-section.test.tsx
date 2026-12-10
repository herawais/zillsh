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

test("FormSection: from lg, the title on the left third and the fields in a panel across the right two", () => {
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
  expect(classes(panel)).toEqual(expect.arrayContaining(["rounded-xl", "border", "bg-card"]));
  expect(panel.contains(screen.getByRole("textbox", { name: "Team name" }))).toBe(true);

  // Nothing narrows it: it is as wide as the page.
  expect([section, ...section.querySelectorAll("*")].flatMap(classes).filter((name) => name.includes("max-w"))).toEqual(
    [],
  );
});

test("FormSection: a section that follows another starts with a rule", () => {
  render(
    <form>
      <p role="alert">Saved.</p>
      <FormSection title="First">
        <input aria-label="One" />
      </FormSection>
      <FormSection title="Second">
        <input aria-label="Two" />
      </FormSection>
    </form>,
  );
  const first = screen.getByRole("region", { name: "First" });
  const second = screen.getByRole("region", { name: "Second" });
  // The rule applies to a section after another section, whatever comes before the first.
  const rule = "[[data-form-section]~&]:border-t";
  expect(classes(first)).toContain(rule);
  expect(classes(second)).toContain(rule);
  expect(first.matches("[data-form-section] ~ *")).toBe(false);
  expect(second.matches("[data-form-section] ~ *")).toBe(true);
});
