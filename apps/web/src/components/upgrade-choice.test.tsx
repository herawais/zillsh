import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { upgradeOf, UpgradeChoice, upgradeWords, type UpgradeValue } from "./upgrade-choice";

afterEach(cleanup);

function Choice({ initial }: { initial: UpgradeValue }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <UpgradeChoice value={value} onChange={setValue} />
      <output>{JSON.stringify(upgradeOf(value))}</output>
    </>
  );
}

const result = () => JSON.parse(screen.getByRole("status").textContent ?? "null");

test("three choices, Don't upgrade modules first; the module names appear only for the list", async () => {
  render(<Choice initial={{ mode: "none", modules: "" }} />);
  const radios = screen.getAllByRole("radio");
  expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  expect(screen.getByRole("radio", { name: /Don't upgrade modules/ })).toBe(radios[0]);
  expect(screen.getByRole("radio", { name: /Upgrade these modules/ })).toBe(radios[1]);
  expect(screen.getByRole("radio", { name: /Upgrade all modules/ })).toBe(radios[2]);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(result()).toEqual({ upgrade: "none" });

  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Upgrade these modules/ })));
  const modules = screen.getByRole("textbox", { name: "Modules to upgrade" });
  fireEvent.change(modules, { target: { value: "sale_custom, website_theme sale_custom" } });
  expect(result()).toEqual({ upgrade: ["sale_custom", "website_theme"] });

  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Upgrade all modules/ })));
  expect(result()).toEqual({ upgrade: "all" });
});

test("a list needs names Odoo can have", () => {
  expect(upgradeOf({ mode: "list", modules: " , " })).toEqual({ error: "Name at least one module, such as sale_custom." });
  expect(upgradeOf({ mode: "list", modules: "sale_custom, sale-custom" })).toEqual({
    error: "sale-custom isn't a module name: letters, digits and _ only.",
  });
  expect(upgradeOf({ mode: "none", modules: "ignored-here" })).toEqual({ upgrade: "none" });
});

test("an error shows under the module names", () => {
  render(<UpgradeChoice value={{ mode: "list", modules: "x-y" }} onChange={() => {}} error="x-y isn't a module name" />);
  const modules = screen.getByRole("textbox", { name: "Modules to upgrade" });
  expect(modules.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("x-y isn't a module name")).toBeDefined();
});

test("the words for an update's upgrade", () => {
  expect(upgradeWords("none")).toBe("None");
  expect(upgradeWords("all")).toBe("All modules");
  expect(upgradeWords(["sale_custom", "stock"])).toBe("sale_custom, stock");
});
