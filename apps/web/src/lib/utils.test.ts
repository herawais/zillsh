// @vitest-environment node
import { expect, test } from "vitest";
import { cn } from "./utils";

test("cn keeps the type scale's own sizes beside a text color, and merges them with each other", () => {
  expect(cn("text-tag", "text-status-good-text")).toBe("text-tag text-status-good-text");
  for (const size of ["emphasis", "title", "stat", "mono"])
    expect(cn(`text-${size}`, "text-muted-foreground")).toBe(`text-${size} text-muted-foreground`);
  expect(cn("text-sm", "text-emphasis")).toBe("text-emphasis");
  expect(cn("text-emphasis", "text-xs")).toBe("text-xs");
});
