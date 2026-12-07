---
id: T-024
title: Production updates and neutralized staging copies
area: ansible
status: todo
depends_on: [T-018]
---

# T-024: Production updates and neutralized staging copies

## Goal

`instance_deploy` can give an instance the database its stage needs: a production database that survives builds and is updated, or a staging database that is a fresh, neutralized copy of production.

## Context

- [infra/ansible/AGENTS.md](../../infra/ansible/AGENTS.md)
- [playbook-contract.md](../architecture/playbook-contract.md): `instance_deploy` (T-018)
- [domain-model.md](../architecture/domain-model.md): What a stage means
- [open.md](../decisions/open.md): decisions 20 and 23

## Deliverables

- **`zill_database: copy`**, a new value for `instance_deploy`, with a new variable `zill_copy_from` (the production instance's id, on the same server):
  1. stop the target instance, drop its database;
  2. copy the source database into it with `pg_dump` and `pg_restore`, owned by the target's role (no extension or ownership errors);
  3. copy the source's filestore to the target's data folder, owned by the target user, renamed for the target database;
  4. run Odoo's own `neutralize` on the copy, so it sends no mail, runs no scheduled actions and talks to no outside service;
  5. update the repository's modules (`-u`), then start as usual.
  The source instance keeps running throughout, and its database and files are never written.
- **`zill_database: keep`** (from T-018) updates the repository's modules on the existing database; a production first build uses `fresh` with `zill_demo: false`.
- **The contract** gains `copy` and `zill_copy_from`, and the result gains `database` (`fresh`, `kept` or `copied`).

## Acceptance criteria

1. ansible-lint passes on the production profile.
2. With a deployed source instance holding a record created after install, deploying a second instance with `copy` from it gives a database containing that record, and the copy's filestore holds the source's attachments.
3. In the copy, Odoo reports the database as neutralized (`ir.config_parameter` `database.is_neutralized` is true), outgoing mail servers and scheduled actions are disabled; the source is not neutralized and kept running.
4. A second deploy of the source with `keep` keeps its data.
5. `copy` from an instance that does not exist fails with a clear message, and the target's previous database is untouched when the failure happens before the drop.

## Out of scope

Copies between servers, backups (M4), the mail catcher (M5).

## Notes
