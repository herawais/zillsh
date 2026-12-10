import { expect, test } from "vitest";
import { commitOf, upgradeWords } from "./update";

const repository = (name: string, commit: string, commitMessage: string | null) => ({
  id: name,
  name,
  branch: "main",
  commit,
  commitMessage,
});

test("one repository: its short commit and message; more: how many", () => {
  expect(commitOf({ repositories: [] })).toEqual({ text: "No repository" });
  expect(commitOf({ repositories: [repository("addons", "9f2c1e0aa1", "Fix the invoice report")] })).toEqual({
    commit: "9f2c1e0",
    text: "Fix the invoice report",
  });
  expect(commitOf({ repositories: [repository("addons", "9f2c1e0aa1", null)] }).text).toBe("addons");
  const three = ["a", "b", "c"].map((name) => repository(name, "1234567", "x"));
  expect(commitOf({ repositories: three })).toEqual({ text: "3 repositories" });
});

test("the words for an update's upgrade", () => {
  expect(upgradeWords("none")).toBe("None");
  expect(upgradeWords("all")).toBe("All modules");
  expect(upgradeWords(["sale_custom", "stock"])).toBe("sale_custom, stock");
});
