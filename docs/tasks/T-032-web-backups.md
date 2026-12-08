---
id: T-032
title: Backups in the dashboard
area: web
status: todo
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

**In progress.** Every deliverable is built; lint, the unit tests (33) and the build pass. `e2e/backups.spec.ts` covers all three criteria, but has not yet passed a full fresh-stack run.

- **Team settings, Backups** (`storage-settings.tsx`), for owners: endpoint, region, bucket, prefix, access key, a write-only secret key (left empty, the stored one stays), and the retention counts. Saving shows the API's check: "wrote a test object", or the storage's refusal. Other members see which bucket is used.
- **On each instance** (`instance-backups.tsx`, its own section below the charts): its backups with time (UTC), kind, sizes and status. "Back up now" and "Download" (two links, valid 15 minutes) are for owners and admins; "Restore" is for owners and asks for the instance's host name. The page refreshes itself while a backup or a restore runs.
- **The spec** runs in a new `backups` Playwright project after `monitor`. It connects T-029's storage and makes the fixture's `main` production through the stage API (T-027 owns the stage UI), then redeploys it. It backs up, renames the company over Odoo's JSON-RPC (the external API's JSON twin of XML-RPC) through the test server's Nginx, restores, and polls until the old name is back. It then fetches both download links from the `e2e` service. A developer sees the backups and no buttons.
- **The brief's fresh-stack commands** now start `s3`.
- **Playwright's timeouts are now 60 seconds per test and 30 per `expect`.** The first full run failed two unchanged tests while `next dev` compiled pages for the first time; other agents' stacks were loading the machine.
- **The setup form's unit test** now waits for its button, which can trail the error message by a moment.
