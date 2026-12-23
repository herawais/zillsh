---
id: T-137
title: Backups, restores, copies, and new instances from a backup in the cluster
area: engine
status: done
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

### Results

1. `tsc` and lint pass. The API's unit and e2e tests outside the engine's server and cluster jobs pass: 599 in 82 files, the ones for backups and instances among them. The web app's `tsc` and its 561 unit tests pass with the new types.
2. `cluster-backups.spec.ts` (new), 9 tests in 21 minutes, about 8 of them for the first creations. Its first run stopped at a wrong expectation of the test (`True` for Odoo 17's `true`); nothing else changed before the run that passed. Times of the runs: backup 3 to 4 s, restore 26 to 35 s, a broken backup 8 s, one Odoo doesn't start on 100 s (with Odoo's limit cut to one minute), into a stopped instance 15 s, a copy 237 s (nearly all of it the build), a zip 3 s, removal with a final backup 15 s.
3. By hand, with SIGKILL on the `api` container and the cluster beside it, by the marker in the run's log. Each time one database, one filestore and one `odoo.conf` were left, no Job or Secret of the run, and the data the table says. The page answered 200 after the first kill, the fourth and the fifth; after the second and third only Nginx's redirect to HTTPS was seen, the company's name being read from the database:

   | Killed while | At the kill | After the restart |
   |---|---|---|
   | restoring the backup's database | two databases, a Job | its own data |
   | stopping Odoo, before the record changed | two databases, no Odoo | its own data |
   | starting Odoo, after the record changed | two databases | the restored data |
   | deleting the old filestore | two databases, a Job | the restored data |
   | a copy was building its release | two databases, the build's Job | its own data |
   | a new instance was unpacking a backup | one database, a Job | `failed`, nothing left but its empty volume and role |

   What each step leads to, and why, is in [cluster-layout.md](../architecture/cluster-layout.md#its-data).
4. `backup-jobs`, `instance-jobs` and `instance-remove` pass unchanged, 11 tests in 22 minutes, on Ubuntu 24.04.
5. The new spec looks for the S3 key, the folder's SSH key, the test server's key and the databases' passwords in every object of the cluster but the Secrets, in the runs, jobs, activity and notifications, and finds none. The only Secrets that held a storage were those of `backup`, `restore` and `export` steps.

Also by hand: **a full volume** (a small file system in its place) failed the restore with "The instance's volume is full: there is no room for the filestore", the instance unchanged and nothing left. **A backup of the cluster** started an instance on a server with Ubuntu 26.04 and Postgres 18, its attachment's file readable and the page 200; on 24.04 the spec sees the refusal.

The cluster's other specs, `cluster-instance`, `cluster-domains` and `cluster-check`, still pass: 13 tests, with the engine's metrics and SSH ones 34, in 28 minutes.

### Choices

- **`instances.database_name`,** null for `zill_<id>`. A new database is `zill_<id>_<first 8 characters of the run>`; the role keeps its name for good and owns them all. CloudNativePG's reclaim policy `delete` drops the database with its object, which the spec checks in `pg_database`.
- **A deploy with a copy or a backup** fills first, then builds, neutralizes and upgrades, all beside the running Odoo. A failed upgrade there changes nothing, unlike in a plain update.
- **A restore off production is neutralized.** A server doesn't do that for a restore, only for a copy or a new instance.
- **A failed restore leaves the instance's status as it was,** as its data are. On a server it is `failed`.
- **A stopped instance** stays `stopped` during a restore, and keeps the previous data until its next start.
- **A copy takes its own and its source's turn at once, or neither,** and tries again after 5 seconds, so two copies in opposite directions can't block each other.
- **The source's password** isn't copied: the step reads it from the source's own Secret.
- **Zips** are of no instance, so they run one at a time in the cluster. A removed instance's backup is exported in the cluster if it was made there, since a server's Postgres may be older.
- **`supports.keepOnRemoval`** is the new word. The chart's Role didn't change.
- **At startup, for servers too:** a backup a restart cut off is now `failed`. It stayed `running` for ever, which kept the schedule from making another. An instance whose restore was cut off is `failed` on a server; it stayed `updating`.

### For T-138

- `supports.backups` and `supports.copies` are true in the cluster, `supports.keepOnRemoval` false. The removal dialog shows the boxes for keeping parts by `backups`: until it reads `keepOnRemoval`, they show in the cluster and answer 409.
- `supports.fixture.ts` has the new word only. Its `inTheCluster` still says false for `backups`, `copies` and `domains`.
- `database` of an instance changes after each restore or copy.
- The API doesn't tell the Postgres version of a backup; a server's is in `facts.postgresVersion`. The refusal comes from the run.
- A failed run's error may start with "With the new data:", with Odoo's last log lines after it.

### Limits

- **If Zillsh is killed after the switch and Odoo then doesn't answer on the new data,** it doesn't go back by itself: both stay, and the run's log names the previous database. Restoring again works, and deletes the others once Odoo answers.
- **A backup cut off by a restart** may leave incomplete files in the storage, on a server too. Deleting the failed backup deletes them.
- **A restore or a copy needs room** for a second filestore, but for a database-only backup of the same instance.
- **M33** must read `databaseOf` for sizes and login links: `sizes.ts`, `token.ts` and `odoo-users.ts` still write `zill_<id>`, which is right on servers, the only place they run.

### Not checked

- Storage of more than one node, a node lost during a restore, large databases, and a full Postgres volume.
- An SFTP storage that isn't a server's folder: the same variables and script, tested in T-135.
- The other server specs of the engine: `instance-configure`, `-domains`, `-restart`, `-stop-start`, `-tools`, the three `server-*` and `ansible-runner`. The queue's code they share changed, which the server specs of criterion 4 and the cluster's do run.
- `chart-test.sh`: the chart didn't change. The browser tests: T-138's.
- Python requirements and settings from a server's backup, in the cluster: the API's part is tested, the build's by `cluster-instance.spec.ts`.
