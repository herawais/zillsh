---
id: T-024
title: Production updates and neutralized staging copies
area: ansible
status: done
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

**Done.** All five acceptance criteria were run and pass, on a test server bootstrapped fresh for this task. Source A (`main`) and copy B (`staging`), at Odoo 17.0:

1. ansible-lint: 0 failures, 0 warnings, production profile.
2. A held a record, an attachment and an active mail server, all created after install. Deploying B with `copy` from A exits 0 with `"database": "copied"`. B's database holds the record, and B's `data/filestore/zill_bbbb2222/` holds the attachment's file with its content, owned by B's user. Every object in B's database belongs to B's role.
3. In B, `database.is_neutralized` is `true`. The copied mail server is inactive, with its user and password removed. Every scheduled action is inactive except Odoo's own auto-vacuum, which `neutralize` keeps on deliberately. B also has its own `database.uuid`, `database.secret` and `web.base.url`. A is not neutralized, keeps its active server and crons, and kept the same process (MainPID) through the copy.
4. A `keep` deploy of A reports `"database": "kept"`, and its record, attachment and mail server stay.
5. `copy` from `zzzz9999` fails at "Check the copy can be made" with "There is no instance zzzz9999 on this server to copy from." It reports `changed=0`: B's database, data and process are untouched.

Also checked:
- A second `copy` over an existing B (17 s) gives a new copy: a row written only in staging is gone, and the UUID and secret are new again.
- With `zill_mail_catcher`, mail sent through B's Odoo reaches Mailpit tagged `zill_bbbb2222`.
- The admin password survives redeploys: `odoo.conf` stays byte-identical.
- No deploy key, mail password or admin password appears in any log.
- Removing both instances leaves nothing, and the second run reports `changed=0`.

**Open decisions:** used the defaults for 20 and 23. The playbook copies when told; choosing `copy`, or fresh without demo data when production is missing, is the engine's job (T-026).

**Choices made here:**

- **The copy follows Odoo's own database duplication.** Neutralize runs first, before any Odoo process loads the copy. Then `ir.config_parameter.init(force=True)` gives the copy its own `database.secret`, `database.uuid` and `web.base.url`. A copied secret would let anyone running staging (developers have a shell there) sign tokens production accepts.
- **The copy's mail reaches Mailpit.** Odoo's `base/data/neutralize.sql` adds an active mail server at host `invalid`, so `odoo.conf`'s settings never apply and staging mail would vanish. The stage table says staging mail is caught, so with `zill_mail_catcher` the deploy deletes that one server. The copied real servers stay disabled, without credentials.
- **`pg_dump --format=custom | pg_restore --no-owner --no-privileges --role=zill_<target> --exit-on-error`, run as postgres.** Every object belongs to the target's role, and production's grants are not copied. It restored with zero errors.
- **The filestore** is copied by root, then given to the target's user. Sessions are not copied. The database is dumped first, then the files are copied.
- **Checks run before anything changes:** the source must exist (its `instance.env` and its database) and run the same Odoo version.
- **`copy` then installs new modules and updates the others (`-i` and `-u`), like `keep`**, so modules new on the staging branch get installed.
- **`zill_copy_from` is only needed with `copy`**, so deploys the engine sends today stay valid. The result gains `database`; `keep` on a missing database reports `fresh`.
- **Optional hardening, done:** each instance gets a random 40-character `admin_passwd`. It is made on the first deploy, read back from `odoo.conf` on later ones, and handled only by `no_log` tasks.
- **Fixture:** `sample-addons.sh branch <name>` creates or resets a branch at `main`'s head and prints its commit; `publish` leaves only `main`. Documented in `infra/ansible/AGENTS.md`.

**For the owner and other agents:**

- **A first deploy took 30 minutes here,** almost all of it pip building packages: 26 minutes, against 4 to 5 in T-018. Other stacks were running at the same time. That is the engine's default `ZILL_PLAYBOOK_TIMEOUT`. A first deploy on a busy or slow server can time out, and a retry is faster because pip's cache stays. Consider a longer timeout for deploys.
- **Mailpit's state looks ownerless on the test server.** It runs as a dynamic user, and the test server image lacks `libnss-systemd`, so `find -nouser` lists `/var/lib/private/zill-mailpit`. A trace check (T-021) must ignore that folder, or the platform area could add `libnss-systemd` to the image. Real Ubuntu servers have it.
- **Rebase:** T-028 also edits the contract's `instance_deploy` neighbourhood and `server_bootstrap`. I changed only `instance_deploy`'s rows and paragraphs, and the layout's Odoo config bullet plus a new "Copying an instance" section.
