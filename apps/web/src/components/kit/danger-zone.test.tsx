import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { DangerZone } from "./danger-zone";
import { FormSection } from "./form-section";

afterEach(cleanup);

test("DangerZone lists each destructive action with what it does", () => {
  render(
    <DangerZone
      items={[
        {
          title: "Delete team",
          description: "Deletes the team with its memberships and invites.",
          action: <button type="button">Delete team…</button>,
        },
      ]}
    />,
  );
  const zone = document.querySelector("[data-danger-zone]")!;
  expect(screen.getByRole("region", { name: "Danger zone" })).toBe(zone);
  expect(zone.textContent).toContain("Deletes the team with its memberships and invites.");
  expect(screen.getByRole("button", { name: "Delete team…" })).toBeDefined();
});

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
