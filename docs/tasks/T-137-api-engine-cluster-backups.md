---
id: T-137
title: Backups, restores, copies, and new instances from a backup in the cluster
area: engine
status: todo
depends_on: [T-136]
---

# T-137: Backups, restores, copies, and new instances from a backup in the cluster

## Goal

Everything a server's instance does with backups, in the cluster, with the same storages and the same files ([decision 0017](../decisions/0017-instances-in-a-cluster.md), points 18 and 21). A backup from a server starts an instance in the cluster, which is how to move one there. One agent does the API's and the engine's part.

## Context

- `docs/architecture/runtime-image.md` (T-135) and `docs/architecture/cluster-layout.md`; `engine/cluster/`.
- `engine/processors/backup-jobs.ts`, `instance-jobs.ts`; `modules/backups/`; `updates.service.ts` (copies).
- `instance_backup`, `instance_restore`, `backup_export`, `instance_deploy` and `instance_remove` in `docs/architecture/playbook-contract.md`.

## Deliverables

1. **The instance records its database's name.** A restore, a copy or a new instance from a backup fills a new database and filestore folder beside the ones in use, while Odoo runs. Only then does Odoo stop and start on them, and the old ones are deleted. Everything that assumed `zill_<id>` in the cluster reads the record.
2. **A failure before the switch** leaves the instance on its own data and nothing behind. After the switch, the old data goes only once Odoo has answered on the new, so a restore Odoo doesn't start with goes back to the old data. An interrupted run is put right at startup, and what it left (databases, folders, Secrets) is deleted.
3. **Back up now, the schedule, retention, a final backup** and deleting the backups on removal. The overview's and alerts' backup rules count the cluster's production instances again.
4. **Restores,** full and database-only, and into a stopped instance, which stays stopped. **Copies** between two instances of the cluster: a copy also waits for, and holds up, the source's own runs. Off production, a copied or restored database is neutralized as on a server.
5. **New instance from a backup** in the cluster, from any backup of the team, a server's too. A backup of the cluster's starts one on a server with Postgres 18, and is refused with the server's message on an older one.
6. **Odoo's zip** may be built in the cluster, so a team with no server can download it.
7. **Not offered in the cluster:** keeping the database or filestore on removal. A final backup is the way to keep them. `supports` says so by a word of its own, apart from `backups`, which turns true, as does `copies`.
8. **Storages:** S3 and SFTP the cluster can reach. A folder on a server works when the cluster reaches that server's SSH; when it doesn't, the message says what to open. A storage's credentials are only in the Secret of the step that needs them, which runs none of the instance's code, and are deleted when the run ends.
9. **A full volume** fails with a message that says so, before the switch.

## Acceptance criteria

1. `tsc`, lint and unit tests pass, and the e2e files for backups and instances.
2. A spec on the `cluster` service with 17.0: a full and a database-only backup; change data, restore each, and find what should be there, attachments too; a restore into a stopped instance; a broken backup changes nothing; a copy is neutralized; a new instance from a server's backup, and from the cluster's own; the zip; a removal with a final backup leaves nothing but the backup.
3. The API killed during a restore, before and after the switch: the instance answers with one whole set of data, and nothing is left over.
4. The server specs `backup-jobs`, `instance-jobs`, `instance-remove` pass unchanged.
5. No storage credential in a log, an error, a job payload, an argument, or any object but the step's own Secret.

## Out of scope

- Backups of the whole Postgres cluster, which are the operator's. The dashboard (T-138).

## Notes
