---
id: T-135
title: The runtime image backs up and restores, and the development cluster issues certificates
area: platform
status: todo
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
