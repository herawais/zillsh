---
id: T-135
title: A failed update is undone
area: ansible, engine
status: done
depends_on: [T-134]
---

# T-135: A failed update is undone

## Goal

An update that fails leaves the instance as it was. Until now the new code stayed checked out, the new packages stayed installed, and a module upgrade that failed halfway left a half-upgraded database, while Zillsh showed the instance as running. odoo.sh reverts both the code and the database.

## Deliverables

1. `instance_deploy` with `zill_database: keep` puts back the commits, the Python environment, `odoo.conf` and, after an upgrade began, the database and filestore. The rules are in [the contract](../architecture/playbook-contract.md#a-failed-update-is-undone).
2. It refuses an upgrade the disk has no room to copy the database for, before anything changes.
3. A failed update no longer turns off "Log in as…", as `odoo.conf` is the previous one.
4. `sample-addons.sh break`, a commit whose upgrade fails halfway, and a check of it in `instance-jobs.spec.ts`.

## Acceptance criteria

1. `ansible-lint`, the API's lint and `tsc` pass.
2. On the test server: a failed upgrade, a failed `pip` and an Odoo that doesn't start each leave the previous version answering, with nothing left over. A good update still works.
3. `instance-jobs.spec.ts` passes.

## Out of scope

- Instances in the cluster.
- A backup to the backup storage before each update.
- A failed copy or restore, which replaces the database.
- Going back after an update that succeeded.

## Notes

Done on 2026-12-23. Not planned by the owner beforehand: this file came with the pull request.

- **By hand on the test server,** Odoo 17.0 on Ubuntu 24.04: an upgrade that failed after committing to the database, with a `psql` session open; a package that doesn't exist, with a second repository attached in the same update; `workers = abc`, which stops Odoo from starting (203 s, most of it the wait for Odoo). Each time the previous commit, packages, `odoo.conf` and database were back, Odoo answered 200 and nothing was left over. The failed package never stopped Odoo. A good upgrade, a good update after the failures, the refusal for lack of space, and a removal with a killed update's leftovers worked too.
- **`instance-jobs.spec.ts` and `instance-configure.spec.ts`** pass, with the unit tests beside them: 26 of 26 in 19 minutes.
- **Found on the way:** a file of root's in the venv can't be hard-linked by the instance's user, so the copy falls back to a full one.
- **Not run:** Odoo 16.0, 18.0 and 19.0, Ubuntu 26.04, a large database, private submodules, the browser suite, and a failure while putting the previous version back.
- **For the owner:** an upgrade now takes longer by one copy of the database, with Odoo stopped, and is refused on a disk without room for it.
