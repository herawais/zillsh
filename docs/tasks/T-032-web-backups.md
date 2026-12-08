---
id: T-032
title: Backups in the dashboard
area: web
status: done
depends_on: [T-027, T-030, T-031]
---

# T-032: Backups in the dashboard

## Goal

Owners connect backup storage, and the team sees, makes, downloads and restores backups. Its Playwright test is the end-to-end check of M4.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-030's endpoints

## Deliverables

- **Team settings, Backups:** the storage form (endpoint, region, bucket, prefix, keys, retention counts), with the API's check result shown on save. The secret field is write-only.
- **On each instance:** its backups (kind, time, sizes, status), "Back up now", "Download" (two links), and "Restore", which asks to type the instance's host name.

## Acceptance criteria

Playwright tests on a fresh stack prove each of these, and lint, unit tests and the build pass:

1. An owner connects T-029's storage, backs up a production instance, changes data in it, restores the backup, and sees the earlier data again.
2. Download offers two links that fetch the files.
3. A developer sees the backups but no buttons to make, download or restore them.

## Out of scope

Monitoring (M6).

## Notes

**Done.** Every criterion is proven by `e2e/backups.spec.ts` on a fresh stack with the test server and `s3`, in a full suite run (26 passed in 22.1 minutes; the backup test took 3.7). Lint, the unit tests (62) and the build pass. Rebased on main after T-036 and T-027.

1. The owner saves T-029's storage in team settings (the API's write check is shown) and opens the production instance's Backups tab. "Back up now" ends Succeeded. The test then creates a partner through the instance's XML-RPC (T-027's `odoo()` helper), restores the backup by typing the host name, and polls until the partner is gone again.
2. "Download" offers two links. Fetched from the `e2e` service, the database link returns a `pg_dump` custom-format file (`PGDMP`) and the files link a gzip archive.
3. A developer sees the backup, Succeeded, and no "Back up now", "Download" or "Restore".

**Built:**

- **Team settings, Backups** (`storage-settings.tsx`), for owners: endpoint, region, bucket, prefix, access key, a write-only secret key (left empty, the stored one stays), and the daily, weekly and monthly counts to keep. Saving shows the API's check: "wrote a test object", or the storage's refusal. Other members see which bucket is used.
- **A Backups tab on each instance** (`instance-backups.tsx`, `backup-controls.tsx`): backups with time (UTC), kind, sizes and status. "Back up now" and "Download" are for owners and admins; download shows two links, valid 15 minutes. "Restore" is for owners and asks for the instance's host name. While a backup or a restore runs, the tab refreshes itself. A restore's instance turns "deploying" only once its job starts, so for 30 seconds after the request the page refreshes regardless.

**Choices made here:**

- **The tab's seam:** `instance-tabs.tsx` lists the tabs, as T-036 set up. The page renders the backups section and passes it in as `backups`, because only the page knows the instance's branch and project.
- **Specs:** `e2e/backups.spec.ts` runs in a new `backups` project, last, after T-027's `stages`, which leaves `main` production. It changes no stage and deploys nothing, so it never steps on `stages`. But `stages`' last test starts a deploy without waiting for it, and runs on a server go one at a time, so the manual backup may queue 4 to 6 minutes behind it: the spec allows the backup 10 minutes and the test 25. The brief's fresh-stack commands now start `s3`.
- **`e2e/devtools.spec.ts`** (T-036's) compares exact tab lists; they now end with "Backups".
- **Playwright's limits are now 60 seconds per test and 30 per `expect`.** The first full runs failed unchanged tests: other agents' stacks loaded the machine, first page compiles were slow, and Chromium ran out of memory. The owner now runs one web e2e suite at a time.
- **The setup form's unit test** waits for its button, which can trail the error message while the transition ends.

**Outside the web area:** nothing.
