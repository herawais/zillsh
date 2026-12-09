// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { themeColour } from "./brand-mark";

test("the icon's colours are the light theme's primary and its foreground, from globals.css", () => {
  const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
  const root = css.slice(css.indexOf(":root {"), css.indexOf(".dark {"));
  expect(themeColour("primary")).toBe(root.match(/--primary:\s*([^;]+);/)?.[1]);
  expect(themeColour("primary-foreground")).toBe(root.match(/--primary-foreground:\s*([^;]+);/)?.[1]);
});

test("only :root counts, not the dark theme, and a missing token is an error", () => {
  const css = ":root {\n  --primary: #111111;\n}\n.dark {\n  --primary: #eeeeee;\n  --ring: #000;\n}\n";
  expect(themeColour("primary", css)).toBe("#111111");
  expect(() => themeColour("ring", css)).toThrow("globals.css's :root sets no --ring");
});
