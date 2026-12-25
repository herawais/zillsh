import { expect, test } from "vitest";
import {
  canBackUp,
  canChangeSettings,
  canLogInAs,
  canManageInstances,
  canManageIntegrations,
  canManageStorages,
  canManageSubmoduleKeys,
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

test("backup storages: owners and admins add, change and remove them, and pick an instance's; developers read them", () => {
  expect(who(canManageStorages)).toEqual(["owner", "admin"]);
});

test("integrations: owners and admins see, add, test and remove the team's tokens; developers see nothing of them", () => {
  expect(who(canManageIntegrations)).toEqual(["owner", "admin"]);
});

test("submodule keys: owners and admins see, add, choose and delete them", () => {
  expect(who(canManageSubmoduleKeys)).toEqual(["owner", "admin"]);
});

test("logging in to Odoo as one of an instance's users: owners and admins, production included", () => {
  expect(who(canLogInAs)).toEqual(["owner", "admin"]);
});
