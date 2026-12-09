// @vitest-environment node
import { expect, test } from "vitest";
import { databaseOutcome } from "./build-database";

// The deploy's database tasks as Ansible prints them (infra/ansible/roles/odoo_instance).
function deployLog(create: string, copy: string, from = "") {
  return [
    "TASK [odoo_instance : Decide what happens to the database] *********************",
    "ok: [testserver]",
    "",
    "TASK [odoo_instance : Stop the instance] ***************************************",
    "ok: [testserver]",
    "",
    "TASK [odoo_instance : Create the instance's database, empty] *******************",
    `${create}: [testserver]`,
    "",
    `TASK [odoo_instance : Copy the database and files of instance ${from}] ***`,
    copy === "included" ? "included: /workspace/infra/ansible/roles/odoo_instance/tasks/copy.yml for testserver" : `${copy}: [testserver]`,
    "",
    "TASK [odoo_instance : Copy the database of instance k3x9m2pa] *****************",
    "changed: [testserver]",
  ].join("\n");
}

test("a copy names the instance it was copied from", () => {
  expect(databaseOutcome(deployLog("changed", "included", "k3x9m2pa"))).toEqual({
    action: "copied",
    from: "k3x9m2pa",
  });
});

test("a fresh database, and why staging was not copied", () => {
  expect(databaseOutcome(deployLog("changed", "skipping"))).toEqual({ action: "fresh" });
  const log = `Zillsh: building staging with a fresh database: the production instance is failed.\n${deployLog("changed", "skipping")}`;
  expect(databaseOutcome(log)).toEqual({ action: "fresh", why: "the production instance is failed" });
  // Builds from before the rename keep their old line.
  expect(databaseOutcome(log.replace(/^Zillsh:/, "Zill:"))).toEqual({
    action: "fresh",
    why: "the production instance is failed",
  });
});

test("a kept database skips creating one", () => {
  expect(databaseOutcome(deployLog("skipping", "skipping"))).toEqual({ action: "kept" });
});

test("nothing while the database tasks have not run or printed their result", () => {
  expect(databaseOutcome("")).toBeNull();
  expect(databaseOutcome("PLAY [Deploy an Odoo instance] ***\n\nTASK [Gathering Facts] ***\nok: [testserver]")).toBeNull();
  expect(
    databaseOutcome("TASK [odoo_instance : Create the instance's database, empty] ***\n"),
  ).toBeNull();
});
