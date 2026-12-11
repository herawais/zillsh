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
      testIgnore: /(instances|monitoring|devtools|instance|production|backups|settings|overview|layout|screenshots|command-menu)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["setup"],
    },
    // After "chromium": it bootstraps the test server again, which must not run at the
    // same time as e2e/servers.spec.ts's bootstrap. It leaves "shop", the instance the
    // projects after it use, in e2e/.auth/instance-shop.json.
    {
      name: "instances",
      testMatch: /instances\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["chromium"],
    },
    // ⌘K and the shortcuts (e2e/command-menu.spec.ts): after "instances", on web-1 and shop,
    // which it reads and leaves as they are.
    {
      name: "command-menu",
      testMatch: /command-menu\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["instances"],
    },
    // After "instances": it bootstraps the test server again, and reads the readings of
    // the server that e2e/servers.spec.ts bootstrapped.
    {
      name: "monitor",
      testMatch: /monitoring\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["instances"],
    },
    // Uses shop. After "monitor", whose bootstrap of the test server must not run while
    // it reads the instance's mail.
    {
      name: "devtools",
      testMatch: /devtools\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["monitor"],
    },
    // shop's Overview and tabs, before "production" takes its Mail tab away.
    {
      name: "instance",
      testMatch: /instance\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["devtools"],
    },
    // After "instance": it makes shop production, copies it into a new instance and
    // removes that one, while no other playbook runs on the test server.
    {
      name: "production",
      testMatch: /production\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["instance"],
    },
    // After "production", which leaves shop production: it backs shop up and restores
    // it, while no other playbook runs on the test server.
    {
      name: "backups",
      testMatch: /backups\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["production"],
    },
    // After "backups": it edits shop's odoo.conf and requirements.txt and applies them,
    // while no other playbook runs on the test server.
    {
      name: "settings",
      testMatch: /settings\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["backups"],
    },
    // Last of all: walks every page, on the servers, instance, updates, backups,
    // settings versions and activity the projects before it leave; and reads the
    // team's Overview, its dashboard, on the same (e2e/overview.spec.ts).
    {
      name: "layout",
      testMatch: /(layout|overview)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["settings"],
    },
    // Screenshots of every page for a design review, only when ZILL_E2E_SCREENSHOTS names
    // their folder (e2e/screenshots.spec.ts). After "layout", on the same data.
    {
      name: "screenshots",
      testMatch: /screenshots\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["layout"],
    },
  ],
});
