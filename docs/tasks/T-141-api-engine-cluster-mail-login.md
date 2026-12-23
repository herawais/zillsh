---
id: T-141
title: Caught mail and login links of instances in the cluster
area: engine
status: todo
depends_on: [T-140]
---

# T-141: Caught mail and login links of instances in the cluster

## Goal

Off production, an instance in the cluster hands its mail to the catcher, and "Log in as…" works there ([decision 0017](../decisions/0017-instances-in-a-cluster.md), points 24 and 25). One agent does the API's and the engine's part.

## Context

- `modules/devtools/` (mail), `modules/login-links/`, `engine/cluster/instance-files.ts` (`MAIL_GUARD`), `instance-objects.ts` (`noMail`), `cluster-instances.ts` (`login_ready`).
- "Mail" in `docs/architecture/cluster-layout.md`; "Login links" in `docs/architecture/playbook-contract.md`; `infra/ansible/roles/odoo_deps/files/zillsh_login/`.

## Deliverables

1. **Off production, Odoo sends to the catcher** as its own user, so each message has its tag. The catcher replaces `MAIL_GUARD`; the network rule that closes the mail ports stays, so mail still can't leave when somebody adds a mail server of their own. `smtp_*` settings are refused as on a server.
2. **Existing instances change at their next run,** without losing the guard before the catcher is in place. Marking an instance Production, or not, switches both ways.
3. **Copies, restores and new instances from a backup** off production tell `neutralize` that mail is caught.
4. **Reading caught mail** through the same endpoints. An instance sees only messages with its own tag; any other is "not found".
5. **Login links:** the users are read from the database its record names, in an Odoo pod, and a stopped instance's refusal is a clear one. The public key is in `odoo.conf`, the token names the real database, and the file of used links is in the shared data folder.
6. **Off when locks fail:** with the cluster's `lock` fact `failed`, or not known, login links are off, and the message says why and to check the cluster again. The API returns the fact.
7. `supports` turns true for mail, and for login links when the lock allows.

## Acceptance criteria

1. `tsc`, lint and unit tests pass, and the e2e files for devtools and login links.
2. A spec on the `cluster` service with 17.0: a message Odoo sends is caught and read; another instance's isn't found; a message sent straight to a mail server on port 25 doesn't leave; a login link logs in once, and not twice; it works after a restore has changed the database's name.
3. An instance created before this task still can't send real mail, and is caught after its next run.
4. The login link and mail specs on servers pass unchanged.
5. No token, link or message in a log, an error, a job payload or Activity.

## Out of scope

- The dashboard (T-142).

## Notes
