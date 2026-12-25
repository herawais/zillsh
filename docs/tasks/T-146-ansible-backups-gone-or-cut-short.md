---
id: T-146
title: Backups that are gone or cut short
area: ansible
status: in-progress
depends_on: [T-145]
---

# T-146: Backups that are gone or cut short

## Goal

The owner, 2026-12-25: fix the two backup bugs T-135 noted, and release them as v0.17.1.

## Context

- The Notes of [T-135](T-135-platform-cluster-backups-https.md), which found both.
- `infra/ansible/roles/backup/tasks/find.yml` and `infra/ansible/roles/backup/files/odoo_zip.py`, which the runtime image runs too.
- [playbook-contract.md](../architecture/playbook-contract.md), `instance_restore` and `backup_export`.

## Deliverables

1. On a server, a backup whose SFTP folder is gone fails with the contract's message, "… has no database.dump or filestore.tar.gz under …", not with Ansible's own JSON error.
2. Odoo's zip is never made from a `filestore.tar.gz` that was cut short or damaged in its storage, wherever it was cut. The run fails and leaves no zip.

## Acceptance criteria

1. `infra/ansible/tests/test_odoo_zip.py` cuts an archive at every byte: each fails, and the whole one gives all its files. It fails on the old code.
2. `backup-jobs.spec.ts` shows both on the test server, over SFTP, with the instance untouched.
3. `ansible-lint`, and the API's lint, `tsc` and prettier, pass.
4. `infra/docker/odoo-test.sh` passes, since the image carries `odoo_zip.py`.

## Notes

