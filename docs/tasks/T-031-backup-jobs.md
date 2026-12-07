---
id: T-031
title: Backup and restore jobs, schedule and retention
area: engine
status: todo
depends_on: [T-028, T-030]
---

# T-031: Backup and restore jobs, schedule and retention

## Goal

Backups and restores run, production instances are backed up every day, and old backups are deleted by the team's retention policy.

## Context

- [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)
- T-028's playbooks, T-030's entities and contract
- [open.md](../decisions/open.md): decision 24

## Deliverables

- **`instance.backup`** runs `instance_backup` with the storage's decrypted credentials and records the sizes and status on the `Backup`.
- **`instance.restore`** runs `instance_restore`; the instance is `deploying` meanwhile and `running` again after, or `failed`.
- **The schedule:** a repeatable job every hour finds production instances that are `running` and whose last successful scheduled backup is older than 24 hours, and queues a backup for each.
- **Retention:** after each successful backup, the instance's scheduled backups beyond the policy are deleted from the storage and the database. Keep the newest backup of each of the last N days, of the last N ISO weeks, and of the last N months; manual backups are never deleted automatically.

## Acceptance criteria

Tests in `src/engine/` prove each of these against the test server, the fixture repository and T-029's storage, and the API's tests and lint pass:

1. A backup job writes both objects and marks the backup successful with its sizes.
2. A restore job brings back the backed-up data.
3. The schedule queues a backup for a production instance with no backup in 24 hours, and none for development instances or a production instance backed up an hour ago.
4. Retention, given scheduled backups spread over 90 days, keeps exactly what the policy says and deletes the rest from the storage (a unit test of the selection, plus one run against the storage).

## Out of scope

Backups of development or staging instances on a schedule.

## Notes
