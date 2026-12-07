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
