---
id: T-031
title: Backup and restore jobs, schedule and retention
area: engine
status: done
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

**Built** (`src/engine/processors/backup-jobs.ts`, `retention.ts`):
- **`instance.backup`** runs `instance_backup` with T-028's variables. The storage secret is decrypted in memory and passed only in the vars file, as for every playbook. The backup is marked `running`, then `success` with `databaseBytes` and `filestoreBytes` from the result, or `failed`.
  - A failure raises a `run_failed` notification and deletes whatever partial objects the backup left at its key, as T-028's notes advise.
  - After a successful scheduled backup, retention runs for that instance.
- **`instance.restore`** runs `instance_restore`. The instance is `deploying` meanwhile, then `running`, or `failed` with a notification. A restore never runs on an instance that is being removed.
- **The schedule** is the `backup.schedule` job, registered as a BullMQ job scheduler every hour. It queues a scheduled backup, through `BackupsService.backUp()`, for each production instance that is `running` in a team with storage set up. It skips an instance that has a scheduled backup that is queued, running, or successful in the last 24 hours, so a slow backup is never queued twice. An instance that can't be backed up is logged and the others go on.
- **Retention:** for each of days, ISO weeks and months (UTC), keep the newest scheduled backup of each of the last N periods that have a backup. Counting only periods with a backup means a server that stopped backing up never loses its last good backups to the calendar. Files are deleted from the storage first, then rows. Manual backups are never touched. A retention error is logged and doesn't fail the backup; the next one retries.
- **One run at a time per server** (T-021) also covers T-028's warning: a backup and a restore of the same instance never overlap.

**Verified:**
- `retention.spec.ts` (unit):
  - ISO week numbers at year boundaries.
  - 90 daily backups plus a second one today keep exactly 11: 7 days, 2 more weeks and 2 more months.
  - Old backups survive a pause.
- `backup-jobs.spec.ts`, against the test server, the fixture and T-029's storage:
  1. A real backup of the deployed fixture writes `database.dump` and `filestore.tar.gz`, and the backup's sizes match the objects in the storage.
  2. After changing the company name and deleting a filestore file, a restore brings both back. The instance is `running` and answers on its host name.
  3. The schedule queues exactly one backup: for the production instance last backed up 25 hours ago. None for the one backed up an hour ago, a development instance, or a production instance that isn't running. A second pass queues nothing.
  4. Retention against the storage: 90 daily scheduled backups and a manual one. What's left matches the policy, the manual backup stays, and the storage holds exactly the remaining backups' objects.

**Follow-up:** T-028 proposed storing the backup's `odoo_version` (from the result) on `Backup`, so the API could refuse a restore into another Odoo version before it runs. Today the playbook refuses it after downloading, which is safe but slower.
