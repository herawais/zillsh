---
id: T-028
title: Backup and restore playbooks
area: ansible
status: todo
depends_on: [T-018]
---

# T-028: Backup and restore playbooks

## Goal

An instance's database and filestore can be copied to S3-compatible storage and brought back from it, without passing through the control plane.

## Context

- [infra/ansible/AGENTS.md](../../infra/ansible/AGENTS.md)
- [playbook-contract.md](../architecture/playbook-contract.md), [server-layout.md](../architecture/server-layout.md)
- [open.md](../decisions/open.md): decisions 10 and 24

## Deliverables

- **`rclone`** (pinned, checksum verified) installed by `server_bootstrap`; its version in the result.
- **`instance_backup`**: variables `zill_instance_id`, `zill_backup_key` (the object prefix, for example `acme/addons/k3x9m2pa/20261208T020000Z`), and the storage: `zill_s3_endpoint`, `zill_s3_region`, `zill_s3_bucket`, `zill_s3_access_key`, `zill_s3_secret_key` (secret: `no_log`). It writes `<key>/database.dump` (`pg_dump` custom format) and `<key>/filestore.tar.gz`, streaming to the storage without filling the server's disk with a second copy where possible. Result: `database_bytes`, `filestore_bytes`, `odoo_version`.
- **`instance_restore`**: the same storage variables and `zill_backup_key`, plus `zill_instance_id`. It stops the instance, replaces its database and filestore with the backup's (owned by the instance's role and user), and starts it again. The instance's own configuration stays.
- **Credentials never reach the log, a command line or a file on the server outside a 0600 file removed after use.**
- **The contract** gains both playbooks.

## Acceptance criteria

1. ansible-lint passes on the production profile.
2. Against T-029's development storage: backing up a deployed fixture instance writes both objects, and the result's sizes match them.
3. After changing data in the instance, restoring the backup brings back the earlier data and attachments, and the instance answers on its host name again.
4. With wrong credentials, both playbooks fail with a readable message and the instance keeps running with its data.
5. Neither the playbook output nor any process's command line holds the secret key (checked with `ps` during a run, or by design: credentials passed only in the environment or a 0600 file).

## Out of scope

Scheduling and retention (T-031), copying between servers.

## Notes

**Done.** All five acceptance criteria were run and pass, last on a fresh test server (arm64) bootstrapped from scratch after rebasing on main (with T-033), against the `s3` service (versitygw, bucket `zill-backups`). The fixture was deployed at 17.0 as instance `t028main`, with a partner and an attachment added before the backup.

1. ansible-lint: 0 failures, 0 warnings, production profile.
2. `instance_backup` exits 0 in 4 s. The result is `{"database_bytes": 1066243, "filestore_bytes": 669268, "odoo_version": "17.0"}`, and versitygw's folder holds `database.dump` (1066243 bytes, starts with `PGDMP`) and `filestore.tar.gz` (669268 bytes, holding the attachment's file) under the key. An earlier run also matched an S3 `ListObjectsV2` listing signed by curl.
3. Afterwards, the partner was renamed, another created, the attachment deleted along with its file on disk, and a new one added. `instance_restore` then exits 0 in 9 s. The partners are as at backup time, the attachment is back and its content reads back, and the later records are gone. The database is owned by `zill_t028main` with ACL `{zill_t028main=CTc/zill_t028main}` (nothing for `PUBLIC`). No table is owned by another role and no filestore entry by another user. `curl -H 'Host: main-sample-addons.zill.test' http://testserver/web/login` from `e2e` gives 200.
4. Every failure below happens within seconds:
   - Wrong secret key: the backup fails at "Report a storage that cannot be reached" and the restore at "Report a storage that cannot be read", with the storage's `SignatureDoesNotMatch` message.
   - Wrong endpoint: both fail with `connection refused`.
   - A key with no backup: the restore fails with "Bucket zill-backups has no database.dump or filestore.tar.gz under …".

   Odoo's main PID was the same before and after all five, and the data and the host name answered unchanged afterwards. No credentials folder or side database was left.
5. A watcher on the test server read every process's command line and environment about 7 times a second, during the backup (421 rounds) and the restore (615 rounds). It found the key 0 times, while it saw `rclone rcat`/`cat`, `pg_dump`, `pg_restore` and `tar` run. A backup at `-vvv` printed 445 lines, none holding the key. Afterwards no file on the server held it.

Also checked, before the rebase: `server_bootstrap` run twice gives `changed=0` with `rclone_version: "1.76.0"` (again after the rebase, alongside `mailpit_version`). The backup was restored into a second instance (`t028copy`), twice: its data became `t028main`'s and it answered on its host name. A restore into an instance whose `instance.env` claimed 16.0 failed at "Check the backup is of Odoo 16.0" after unpacking, then dropped the side database and left the instance running. Old credentials folders are removed and fresh ones kept. tar's empty archive (an instance without a filestore) is valid and unpacks to nothing.

**Open decisions:** used the defaults for 1 (24.04 only) and 10 (`pg_dump` custom format plus a tar of the filestore, uploaded by rclone from the server to the team's S3-compatible storage). 24 (who restores) is the api's and engine's concern; nothing here depends on it.

**Choices made here:**

- **The credentials go in a file, not in a task's `environment:`.** Ansible writes `environment:` into the command it runs on the server: `sudo … /bin/sh -c '… VAR=value /usr/bin/python3'`. Tested with a canary: it appeared in the command lines of three processes, one owned by `ubuntu` and so visible to every user, and it appears in `-vvv` output too. So `template` (`no_log`) writes rclone's config to `/run/zill-rclone.<random>/rclone.conf`: in memory, root's, a 0600 file in a 0700 folder. Tasks set only `RCLONE_CONFIG=<that path>`, and an `always` block removes the folder. A killed run cannot remove it, so every backup or restore first deletes such folders older than a day.
- **rclone runs as root; `pg_dump`, `pg_restore` and `tar` run as the instance's user and role** (through `runuser`, piped to rclone). No instance can read the credentials. A tampered backup can do nothing beyond its own instance, since it is restored as the instance's role, not as a superuser, and unpacked by its user.
- **Restore unpacks beside the instance, then swaps.** The backup goes into database `zill_<id>_restore` (owned by the role, `CONNECT` revoked from `PUBLIC`) and folder `data/filestore/zill_<id>_restore/` while Odoo keeps running. Next comes a check that `base`'s `latest_version` matches the instance's Odoo version. Only then is the instance stopped, the databases renamed in one transaction (the old one to `zill_<id>_old`), the filestore folders swapped, and the instance started. The replaced ones are removed at the end, and the unpacked ones after a failure. The instance is down for seconds, and the server needs free disk for a second copy of both.
- **Filestore archive entries are relative to the folder** (`./3f/3f2a…`), so a backup restores into any instance of the same Odoo version.
- **tar ending with status 1** (a file changed while read) is accepted: the database is dumped first and refers only to complete files.
- **The first contact with the storage gives up after 3 tries** (`--low-level-retries 3 --contimeout 10s`). With rclone's defaults, the AWS SDK's retries multiply with rclone's own, and a wrong endpoint kept retrying for over 20 minutes. Transfers keep the defaults.
- **rclone 1.76.0 from the `.deb`** on rclone's GitHub releases. The SHA-256 of each architecture is pinned in the role's defaults (checked against both `downloads.rclone.org` and GitHub's `SHA256SUMS`). `rclone_version` comes from dpkg.
- **Storage settings:** provider `Other`, path-style addressing (as the api does), the bucket never created, 32 MiB parts (objects up to about 312 GiB, 128 MiB of memory). rclone reads config values verbatim (checked with `#`, `;`, quotes and `\`), so the playbooks only reject keys with spaces or control characters.

**For the engine (T-031):**

- **Variables**, all strings, for both playbooks: `zill_instance_id`, `zill_backup_key` (the `Backup`'s key from T-030; letters, digits, `.`, `_`, `-` and `/`), `zill_s3_endpoint` (http or https, no path), `zill_s3_region`, `zill_s3_bucket`, `zill_s3_access_key`, `zill_s3_secret_key`. For a restore, `zill_instance_id` is the instance restored into.
- **Results:** `instance_backup` returns `database_bytes` and `filestore_bytes` (integers, the stored objects' sizes) and `odoo_version` (`"17.0"`). `instance_restore` returns `{}`.
- **A restore accepts only a backup of the instance's Odoo version** and fails before stopping it otherwise. T-030's `Backup` has no Odoo version; keeping `odoo_version` from the result would let the api refuse a mismatched restore up front (an api change, not made here).
- **A restore does not update modules.** After restoring a backup taken at another commit, a `keep` deploy aligns the database with the code.
- **A backup that fails after the first upload may leave incomplete objects at its key**; delete them (`deleteBackups()`).
- **Never run two restores, or a backup and a restore, of the same instance at once:** a restore's side names are fixed per instance, and its swap ends the backup's connection. Backups of different instances, or two backups of one, are fine.
- **Timings on the test server:** about 4 s for a backup and 9 s for a restore of the fixture (1 MB database, 0.7 MB filestore). Both grow with the data, so a large instance may need more than `ZILL_PLAYBOOK_TIMEOUT`'s 30 minutes. A run killed on timeout leaves its remote processes running until they end.
- **The fixture for tests:** deploy the fixture, write data, run `instance_backup`, change the data, run `instance_restore`. Use T-029's `ZILL_DEV_S3_*` values; the test server reaches the store at `http://s3:7070`.
