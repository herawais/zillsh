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
      testIgnore:
        /(instances|monitoring|devtools|instance|production|backups|storages|settings|domains|integrations|instance-tools|login-as|overview|layout|about|screenshots|command-menu|submodule-keys|cloud-servers|cluster)\.spec\.ts/,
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
    // The team's submodule keys (e2e/submodule-keys.spec.ts): after "instances", on shop's
    // repository. It deploys nothing, and deletes the keys it adds.
    {
      name: "submodule-keys",
      testMatch: /submodule-keys\.spec\.ts/,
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
    // it, while no other playbook runs on the test server, then reads both on shop's
    // History and opens their logs (T-122). Then (T-125) it prepares Odoo's zip, backs
    // shop's database up alone, and starts a new instance from shop's backup, which it
    // removes once Running, so the projects after it find the instances they did.
    {
      name: "backups",
      testMatch: /backups\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["production"],
    },
    // After "backups", whose S3 storage is the team's default: it adds a folder on shop's
    // server, has shop back up there, has a backup the folder refuses fail and reads its log,
    // and removes it, while no other playbook runs on the test server (e2e/storages.spec.ts).
    // It leaves shop following the default.
    {
      name: "storages",
      testMatch: /storages\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["backups"],
    },
    // After "storages": it edits shop's odoo.conf and requirements.txt and applies them,
    // while no other playbook runs on the test server.
    {
      name: "settings",
      testMatch: /settings\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["storages"],
    },
    // After "settings": it puts Ops on Let's Encrypt, with the fake certbot on the test
    // server, and adds, changes and removes shop's domains, while no other playbook runs
    // on the test server. It leaves shop with four domains (e2e/domains.spec.ts).
    {
      name: "domains",
      testMatch: /domains\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["settings"],
    },
    // After "domains", whose Let's Encrypt and fake certbot it uses: it adds Ops' Cloudflare
    // token, gets a domain in its zone its certificate through Cloudflare's DNS, and removes
    // the token, while no other playbook runs on the test server. It leaves shop with a fifth
    // domain, shop.cf.zill.test, "via Cloudflare DNS" (e2e/integrations.spec.ts).
    {
      name: "integrations",
      testMatch: /integrations\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["domains"],
    },
    // After "integrations": shop's Database tab and log viewer, Stop and Start on shop, and
    // a removal with its boxes on a new instance, while no other playbook runs on the
    // test server (e2e/instance-tools.spec.ts). It leaves shop running.
    {
      name: "tools",
      testMatch: /instance-tools\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["integrations"],
    },
    // After "tools", which leaves shop running: "Log in as…" on shop, the new tab landing in
    // its Odoo as admin and as the demo user, and on watch, which can't make a link yet
    // (e2e/login-as.spec.ts). shop's host name resolves nowhere and its certificate is the fake
    // certbot's: here only, the browser maps the name to the test server and accepts it.
    {
      name: "login-as",
      testMatch: /login-as\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        storageState: adminState,
        ignoreHTTPSErrors: true,
        launchOptions: { args: ["--host-resolver-rules=MAP shop.zill.test testserver"] },
      },
      dependencies: ["tools"],
    },
    // After "login-as": connects Ops to T-109's fake Hetzner and DigitalOcean, creates a server
    // at Hetzner from Add server, which the fake makes as the cloudserver container, follows its
    // creation and bootstrap to Ready, deletes it with its machine, and removes both tokens
    // (e2e/cloud-servers.spec.ts). Its bootstrap runs on cloudserver, which must be running and
    // fresh, never on the test server. It leaves Ops as it was, but for Activity.
    {
      name: "cloud",
      testMatch: /cloud-servers\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["login-as"],
    },
    // After "cloud": in a team of its own, adds the cluster Zillsh runs in, creates an instance
    // there, opens, stops, starts and removes it, then removes the cluster (e2e/cluster.spec.ts).
    // It runs on the cluster service, never on the test server, and skips without it. Its
    // instance's host name leads to the cluster's Ingress, for Log in as…'s new tab.
    {
      name: "cluster",
      testMatch: /cluster\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        storageState: adminState,
        ignoreHTTPSErrors: true,
        launchOptions: { args: ["--host-resolver-rules=MAP orchard.zill.test cluster"] },
      },
      dependencies: ["cloud"],
    },
    // Last of all: walks every page, on the servers, instance, its history, backups,
    // settings versions, domains and activity the projects before it leave; and reads
    // the team's Overview, its dashboard, on the same (e2e/overview.spec.ts); and the About
    // page (e2e/about.spec.ts).
    {
      name: "layout",
      testMatch: /(layout|overview|about)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: adminState },
      dependencies: ["cluster"],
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
