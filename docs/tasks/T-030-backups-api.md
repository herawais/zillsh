---
id: T-030
title: Backup storage and backups
area: api
status: todo
depends_on: [T-029]
---

# T-030: Backup storage and backups

## Goal

A team connects its S3-compatible storage, then backs up, restores and downloads its instances' backups.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md)
- [domain-model.md](../architecture/domain-model.md): BackupStorage, Backup
- [open.md](../decisions/open.md): decisions 10 and 24

## Deliverables

- **Entities and a migration:** `BackupStorage` (one per team: endpoint, region, bucket, path prefix, access key, secret key encrypted, retention: daily, weekly and monthly counts with defaults 7, 4 and 3) and `Backup` (instance, storage, kind `scheduled` or `manual`, object key, status, run, sizes, created at). Backups survive their instance being removed (the instance's id and host name are kept on the backup).
- **The job contract** (engine writes it in `jobs.ts`, T-031): `instance.backup` `{ backupId, runId }` and `instance.restore` `{ backupId, instanceId, runId }`. This task adds them to `jobs.ts` as a contract-only change, as T-019 did.
- **Endpoints** (owners and admins change; everyone in the team reads):

  | Method and path | Does |
  |---|---|
  | `GET`/`PUT /teams/:teamId/backup-storage` | Read (never the secret) or set the storage. Owners only for `PUT`. Setting it checks access with the S3 SDK (a test write and delete) and answers 422 with the reason when it fails |
  | `GET /teams/:teamId/backups?instanceId=` | Backups, newest first |
  | `POST /teams/:teamId/projects/:projectId/branches/:branch/backups` | A manual backup of the branch's instance |
  | `POST /teams/:teamId/backups/:backupId/restore` `{ instanceId, confirm }` | Owners only. `confirm` must equal the target instance's host name. Restoring into production is allowed only from a backup of the same project |
  | `GET /teams/:teamId/backups/:backupId/download` | Two pre-signed URLs (database and filestore), valid 15 minutes |

- **The object key:** `<prefix>/<team id>/<project slug>/<instance id>/<UTC timestamp>`.

## Acceptance criteria

End-to-end tests against T-029's storage prove each of these (workers off), and the API's tests, lint and OpenAPI check pass:

1. Setting storage with wrong credentials gets 422 with the S3 error; with the right ones it is saved, and the secret is encrypted and never returned.
2. A manual backup creates a `Backup` and a queued run, and enqueues `instance.backup` with ids only.
3. Download returns two URLs that fetch objects placed at the backup's key.
4. Restore needs the exact host name, is owners only, and enqueues `instance.restore`; restoring another project's backup into production gets 409.
5. A developer can list backups but not create, restore or download them.

## Out of scope

Running backups and the schedule (T-031).

## Notes
