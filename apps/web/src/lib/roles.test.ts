import { expect, test } from "vitest";
import {
  canBackUp,
  canChangeSettings,
  canManageInstances,
  canOpenShell,
  canRemoveInstance,
  canRestore,
  canSwitchProduction,
  type Role,
} from "./roles";

const roles: Role[] = ["owner", "admin", "developer"];
const who = (allowed: (role: Role) => boolean) => roles.filter(allowed);

// The M12 spec's Roles table.
test("creating instances, their repositories, Update now and copies: owners and admins", () => {
  expect(who(canManageInstances)).toEqual(["owner", "admin"]);
});

test("Production: owners switch it; owners remove any instance, admins all but production", () => {
  expect(who(canSwitchProduction)).toEqual(["owner"]);
  expect(who((role) => canRemoveInstance(role, false))).toEqual(["owner", "admin"]);
  expect(who((role) => canRemoveInstance(role, true))).toEqual(["owner"]);
});

test("restoring is for owners, backing up for owners and admins", () => {
  expect(who(canRestore)).toEqual(["owner"]);
  expect(who(canBackUp)).toEqual(["owner", "admin"]);
});

test("a shell: everyone off production, developers not on it", () => {
  expect(who((role) => canOpenShell(role, false))).toEqual(["owner", "admin", "developer"]);
  expect(who((role) => canOpenShell(role, true))).toEqual(["owner", "admin"]);
});

test("odoo.conf and requirements.txt: owners and admins change them, production included; developers read them", () => {
  expect(who(canChangeSettings)).toEqual(["owner", "admin"]);
});
