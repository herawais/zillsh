// @vitest-environment node
import { expect, test } from "vitest";
import { instancesViewOf } from "./instances-view";

test("the Instances list shows as a list by default", () => {
  expect(instancesViewOf(undefined, undefined)).toBe("list");
});

test("the last choice, from the cookie, when the URL names none", () => {
  expect(instancesViewOf(undefined, "cards")).toBe("cards");
  expect(instancesViewOf(undefined, "list")).toBe("list");
});

test("a ?view= in the URL wins over the cookie", () => {
  expect(instancesViewOf("list", "cards")).toBe("list");
  expect(instancesViewOf("cards", "list")).toBe("cards");
  expect(instancesViewOf("cards", undefined)).toBe("cards");
});

test("anything else is ignored", () => {
  expect(instancesViewOf("table", "cards")).toBe("cards");
  expect(instancesViewOf("table", "grid")).toBe("list");
});
