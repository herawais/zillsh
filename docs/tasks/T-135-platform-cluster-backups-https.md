---
id: T-135
title: The runtime image backs up and restores, and the development cluster issues certificates
area: platform
status: done
depends_on: [T-134]
---

# T-135: The runtime image backs up and restores, and the development cluster issues certificates

## Goal

What M32's engine work ([decision 0017](../decisions/0017-instances-in-a-cluster.md), points 18, 20 and 21) stands on: scripts in the runtime image for backups, restores, copies and Odoo's zip, and cert-manager with a certificate authority in the `cluster` service.

## Context

- `docs/architecture/runtime-image.md`, `infra/docker/odoo.Dockerfile`, `infra/docker/odoo/`, `infra/docker/odoo-test.sh`.
- The servers' way, whose files, checks and messages these must match: `infra/ansible/roles/backup/`, and `instance_backup`, `instance_restore`, `backup_export`, and `copy` and `restore` of `instance_deploy` in `docs/architecture/playbook-contract.md`.
- `infra/docker/cluster/`, `infra/docker/cluster.Dockerfile`, `infra/docker/k3s-images.txt`, `infra/helm/zillsh/templates/instances.yaml`, `apps/api/src/engine/cluster/rights.ts` and its spec.

## Deliverables

1. **Scripts in the image,** with their contract in runtime-image.md:
   - **back up:** the database and, unless told not to, the filestore, streamed to S3 or SFTP: the same files, names and formats as a server writes, so a backup moves both ways. The result has the sizes.
   - **unpack a backup:** into a new, empty database and a new filestore folder, after the server's checks: the storage can be read, the backup is complete, Postgres is new enough, the Odoo version is right. A database-only backup clears the asset bundles.
   - **copy:** the same, from another instance's database and filestore, which are only read.
   - **delete a filestore folder** that nothing uses any more.
   - **export:** Odoo's zip, with the role's `odoo_zip.py`.
   - The `database` script learns to neutralize a copied or restored database, as a server does, with its own secret and UUID, and to set the admin password if a server does so there.
   - None of them but `database` runs an instance's code. The storage's credentials are read from mounted files, only by these scripts, never printed or passed as an argument. SFTP checks the recorded host key.
   - The roles' files are shared as they are, not copied, wherever they can be.
2. **The chart's Role** may read (`get`, `list`) cert-manager's `certificates` and ACME `challenges` in the instances' namespace, and no more. `rights.ts` says the same, but a cluster without cert-manager must still pass the check of "This cluster".
3. **The `cluster` service** has cert-manager, pinned, and an ACME authority of its own (Pebble or alike), with a `ClusterIssuer` that proves domains over HTTP-01 through the Ingress. So a good domain gets a certificate as from Let's Encrypt, and a bad one fails for a real reason. `ZILL_CLUSTER_INGRESS_ANNOTATIONS` names the issuer in development. Tests can point a host name at the Ingress.
4. **The guide** says what HTTPS needs in the preview section: the issuer annotation, and what an Ingress controller that redirects to HTTPS by itself does while a certificate is missing. Only what T-136 makes true is worded as coming.

## Acceptance criteria

1. `odoo-test.sh` passes on this machine's processor, with new checks against the `s3` service and an SFTP server: back up and unpack both kinds of backup, copy, export, a wrong password, a wrong host key, an incomplete backup, a database of another Odoo version. No secret in output or arguments.
2. A backup made by a server's playbook unpacks in the image, and one made by the image restores with `instance_restore` on a server with Postgres 18, or, if the test server has 16, is refused with its message.
3. `dc up -d --wait cluster` starts from nothing and again after a stop; an Ingress with the issuer's annotation gets a certificate, and one for a name that leads nowhere says why it didn't.
4. `chart-test.sh render`, `rights.spec.ts`, and `cluster-check.spec.ts` pass.

## Out of scope

- The engine, the API and the dashboard (T-136 to T-138).

## Notes

Done on 2026-12-23, on an arm64 Mac.

### Results

1. **Passed.** `infra/docker/odoo-test.sh`: all 98 checks, in 326 s. Two full runs before it failed only "the watch saw the scripts run": the test looks at the processes' arguments at intervals, and at 0.2 s it could miss the short `git clone`. It now looks every 0.05 s and has one check per program. Its new part takes under a minute: S3, OpenSSH with a key and rclone's own SFTP server with a password; everything the criterion names; and also a cut-off filestore and dump, a newer Postgres, files and links that would leave the folder, a full volume, and Odoo's zip. By hand: the SFTP server stopped in the middle of a restore and of a backup (both failed with "connection lost"), and a filestore of 900 MB within 512 MiB of memory (backup 24 s, restore 4 s, zip 21 s).
2. **Passed, both ways,** with the test server on Ubuntu 26.04 (Postgres 18). `instance_backup`'s backup unpacked in the image, and the image's went in with `instance_restore`: the same tables, attachments and files, a changed company name came along, and Odoo's login page answered.
3. **Passed.** From no volumes, images in the host's Docker: 112 s. After `stop`: 20 s. In a new container: 22 s. Memory: about 1.6 GB. A good name had its certificate after 19 to 21 s, also from the new authority after a restart. A name that leads nowhere says why in its `Challenge`: `… dial tcp: lookup gone.nowhere.zill.test on 10.43.0.10:53: no such host`. Put right, one got its certificate by itself after 15 s.
4. **Passed.** `chart-test.sh render`, `rights.spec.ts` and `cluster-check.spec.ts`; the last one's full check also with cert-manager removed from the cluster. With the API's kubeconfig, `can-i` allows `get` and `list` on both kinds in the instances' namespace, and nothing else on them there or elsewhere.

Also passed: `ansible-lint`, the API's lint, and `backup-jobs.spec.ts` for servers (4 tests, 766 s, Ubuntu 24.04), since `odoo_zip.py` changed.

### Choices

- **`storage.json` has the playbooks' variable names,** so the engine can write what it already prepares for a server.
- **`odoo_zip.py` changed by one condition:** it runs `pg_restore` as `nobody` only where it runs as root. `dump_versions.py` is as it was. rclone's configuration and the storage's messages are Jinja in the role, so `storage.py` says them again, and each file it follows is named in it.
- **The filestore is unpacked by Python,** not `tar`: only folders and plain files, so no link is ever made. An instance's own code can write to the volume during a backup, so no link there is followed either.
- **`keep_filestore`** isn't in the task. A database-only restore gives the database a new name, and Odoo finds a filestore by that name, so without it the instance's own files would be lost. Hard links make it instant, and the old database keeps its files.
- **The admin password** isn't touched by a copy or a restore, as on a server.
- **The mail server that `neutralize` adds** (host `invalid`) stays. A server deletes it for its mail catcher, which the cluster gets with M33.
- **One message differs from a server's:** "this cluster runs Postgres 18", not "this server".
- **Pebble runs in the cluster,** with its DNS server at `http://cluster:8055` (AGENTS.md). Names under `zill.test` count only in the cluster.

### For T-136

- **One `tls` entry per domain** on the Ingress, each with its own `secretName`: cert-manager then makes one `Certificate` per entry, named after the Secret. The Role can't create or delete one, and needn't. Taking an entry out deletes its `Certificate`; putting it back tries again at once, with a new count of failures.
- **The Secret stays** when its `Certificate` goes. Delete it, or a removed domain leaves its key behind. It has no Zillsh label.
- **Where the reason is.** While a proof is pending: `status.reason` of the `Challenge` (`spec.dnsName`). A name that leads nowhere stays pending for a long time and never becomes "failed", so a run needs its own limit. When the authority refuses: the `Certificate`'s condition `Issuing`, `False`, with the authority's own words, within a second (try `refused.zill.test`). cert-manager then waits before it tries again, an hour by its documentation; the wait wasn't observed.
- **The expiry** is `status.notAfter` of the `Certificate`.
- **One proof at a time for a name:** a second `Certificate` for the same name waits, with an empty reason.
- **Traefik answers HTTPS for a host at once,** with a certificate of its own until the right one is there, and keeps answering HTTP.
- `Orders` aren't readable. Nothing above needed them.

### For T-137

- **Create the new database empty,** then `restore` or `copy`, then `database` with `neutralize` (off production) and an `odoo.conf` that has the new `db_name` and `dbfilter`. That is a container of its own, after the storage's: an init container's Secret mount isn't seen by the next one.
- **After a failure** the script removes its folder, and the engine drops the database. After a killed one, `delete-filestores` too.
- **A backup's SQL runs as the instance's role,** which owns the instance's live database as well. The same is true on a server.
- **What the tools say** appears in the log when each step ends, not while it runs.

### Not checked

- The scripts as Jobs in the cluster; the test runs them in Docker as a pod would. Hard links on NFS or CephFS, and the copy where there are none.
- A real Postgres 19 backup (a changed header stood in for it), a server with Postgres 16 refusing the image's backup, and a full Postgres volume.
- An amd64 image, a real authority, ingress-nginx (the guide's advice about its redirect is from its documentation), an authority that fails a proof cert-manager's own check passed, and a renewal.
- The whole `chart-test.sh`.

### Found, not changed

- **Restoring on a server from SFTP when the backup's folder is gone** fails with Ansible's `from_json … Expecting value` instead of "has no database.dump …" (`roles/backup/tasks/find.yml`): `rclone lsjson` prints half a list there. Nothing is changed on the server. A task for ansible.
- **`odoo_zip.py` doesn't check the end of `filestore.tar.gz`,** so a file cut off between two of its members would make a zip without the rest (Python's `tarfile` reads such a file without an error; not tried on a server). Backups that ended well are whole, so this needs damage in the storage.
