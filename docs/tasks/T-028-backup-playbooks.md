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
