import { defineConfig, devices } from "@playwright/test";
import { adminState } from "./e2e/test-user";

// Runs in the e2e service against a fresh dev stack; see "End-to-end tests" in AGENTS.md.
export default defineConfig({
  testDir: "e2e",
  // next dev compiles a page on its first visit: several seconds, and on a busy machine
  // (other stacks running beside this one) more than the defaults allow.
  timeout: 60_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: process.env.ZILL_E2E_BASE_URL, // http://web:3000 in the e2e service
    trace: "retain-on-failure",
  },
  projects: [
    // Completes /setup and saves the logged-in state (e2e/auth.setup.ts).
    { name: "setup", testMatch: /.*\.setup\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "chromium",
      testIgnore: /(projects|monitoring|devtools|instance|stages|backups|pipeline|settings|layout)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["setup"],
    },
    // After "deploy": it bootstraps the test server again, and reads the readings of
    // the server that e2e/servers.spec.ts bootstrapped.
    {
      name: "monitor",
      testMatch: /monitoring\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["deploy"],
    },
    // After "chromium": it bootstraps the test server again, which must not run at the
    // same time as e2e/servers.spec.ts's bootstrap.
    {
      name: "deploy",
      testMatch: /projects\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["chromium"],
    },
    // Uses the instance that e2e/projects.spec.ts deploys. After "monitor", whose
    // bootstrap of the test server must not run while it reads the instance's mail.
    {
      name: "devtools",
      testMatch: /devtools\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["monitor"],
    },
    // The instance record's Overview and tabs, on the same instance. After "devtools",
    // which makes it production for a while, so the tabs it expects stay put.
    {
      name: "instance",
      testMatch: /instance\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["devtools"],
    },
    // After "instance": it makes the main instance that "deploy" made
    // production, whose mail is then sent and whose shell developers lose.
    {
      name: "stages",
      testMatch: /stages\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["instance"],
    },
    // Last, after "stages", which leaves main production: it backs main up and
    // restores it, while no other playbook runs on the test server.
    {
      name: "backups",
      testMatch: /backups\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["stages"],
    },
    // Last, after "backups": it builds the branches that "deploy" and "stages" made,
    // watching their cards change live, while no other playbook runs.
    {
      name: "pipeline",
      testMatch: /pipeline\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["backups"],
    },
    // After "pipeline": it changes the staging instance's Odoo configuration and Python
    // packages, whose runs restart it, while no other playbook runs.
    {
      name: "settings",
      testMatch: /settings\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["pipeline"],
    },
    // Last of all: walks every page, on the servers, project, instance, builds,
    // backups and activity the projects before it leave.
    {
      name: "layout",
      testMatch: /layout\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["settings"],
    },
  ],
});
