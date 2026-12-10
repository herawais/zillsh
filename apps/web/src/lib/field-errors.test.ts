import { expect, test } from "vitest";
import { fieldErrors } from "./field-errors";

const fields = ["name", "domain", "serverId"] as const;

test("each validation message goes under the field it starts with; the rest is the form's", () => {
  const error = {
    message: [
      "name must be 2 to 32 lowercase letters, digits and -, starting with a letter and not ending with -",
      "domain must be a lower-case host name, such as shop.example.com",
      "language must be an Odoo language code",
    ],
  };
  expect(fieldErrors(error, fields)).toEqual({
    byField: {
      name: ["name must be 2 to 32 lowercase letters, digits and -, starting with a letter and not ending with -"],
      domain: ["domain must be a lower-case host name, such as shop.example.com"],
    },
    form: ["language must be an Odoo language code"],
  });
});

test("a single sentence is placed by the guess, or kept for the form", () => {
  const guess = (message: string) => (message.includes("name") ? ("name" as const) : undefined);
  expect(fieldErrors({ message: "This team already has an instance with that name" }, fields, guess).byField).toEqual({
    name: ["This team already has an instance with that name"],
  });
  expect(fieldErrors({ message: "Server web-1 is not ready: bootstrap it first" }, fields).form).toEqual([
    "Server web-1 is not ready: bootstrap it first",
  ]);
});

test("a body without a message still says something", () => {
  expect(fieldErrors(undefined, fields)).toEqual({ byField: {}, form: ["Something went wrong. Try again."] });
});
