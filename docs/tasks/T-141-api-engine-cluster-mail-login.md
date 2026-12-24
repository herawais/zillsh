---
id: T-141
title: Caught mail and login links of instances in the cluster
area: engine
status: done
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

Done on 2026-12-24.

### Results

1. **`tsc`, lint, prettier:** clean. The API's e2e files (`login-links` and `devtools` among them), the unit tests of `modules`, `config`, `engine/cluster`, `engine/metrics` and `engine/ssh`, and the server specs of 4: 650 tests, all passed in one run. An earlier run of a few files, before the test server was started, had 5 failures: 4 for want of it, and one old expectation that this task changes.
2. **`cluster-mail-login.spec.ts`** (new, on the `cluster` service, 17.0, about 15 minutes, most of it builds): the last run of the whole file passed, 6 of 6. Before it:
   - First: 2 of 5 passed. The third asked for a column that doesn't exist, and the update it left running failed the other two.
   - Second: 4 of 5. The login link after the restore got a 502, below. The test now waits until the site answers, as the other cluster specs do.
   - Third, only that test and the one it builds on: both passed. Then the sixth test and two checks were added, below.

   It covers:
   - a message Odoo sends is caught, listed and read; another instance's is a 404, and is in no list but its own;
   - a mail server of the test's own, on port 25, is reached neither straight from the pod nor through a mail server in the database; nor is its port 1025, nor the catcher's API;
   - Production switched on (mail reaches that server, reading is a 404) and off again (closed, and caught);
   - a login link opened twice at the same moment, and once more: one 303 with a session that opens `/web`, and two 403s. Again after a restore changed the database's name, where mail is still caught. The Job that neutralizes is told of the catcher;
   - settings that are undone on a guarded instance: the same pod, still guarded, the network rule still there;
   - a switch of Production that a restart of Zillsh cut off, both ways: the network rule comes back, and a pod that sends off production is replaced.
3. **An instance from before this task** is simulated: created with the catcher hidden from the engine, so its pod has the guard, with login links marked not ready and the mail server `invalid` added to its database. It sent nothing, its run warned, and after a restart its mail was caught.
4. **On servers:** `login-links.e2e-spec.ts`, `devtools.e2e-spec.ts`, `instance-jobs.spec.ts` and `instance-tools.spec.ts` passed, unchanged. A token's fixed bytes are the same.
5. **Secrets:** the spec looks for each token and each message's text in the API's and the engine's log, the logs of Odoo's and Nginx's pods (running and stopped), the runs, Activity, the notifications and the queue's jobs. None is there.

The other cluster specs: `cluster-instance` (1 test), `cluster-backups` (9), `cluster-tools` (5) and `cluster-domains` (8) passed at once. `cluster-check` (4) had 3 failures after them, as it expects an empty cluster and `cluster-backups` leaves two instances; with those deleted it passed. `cluster-instance.spec.ts` was changed: it expected the guard's message off production, and now a mail server on port 25 that isn't reached.

### Choices

- **The pod's template says what becomes of its mail:** the guard's mount, the label `zillsh/mail=caught`, or neither. A run, a rollback and the recovery after a restart of Zillsh go by the running pod, not only by the record.
- **The guard stays for a cluster without the catcher,** as with an older chart: mail is blocked, and the run says to upgrade the chart. Whether there is one is asked at each run, by its Service.
- **The mail server `invalid`,** which `neutralize` added to data before this task, is deleted after Odoo answered, in every run that starts it. If that fails, the run warns, and mail stays in.
- **Port 1025** is closed too, but to the catcher.
- **Login lines are always in `odoo.conf`,** whatever the `lock` fact says. The API alone turns login links off, so a new check of the cluster is enough to turn them on.
- **A lock that is `slow`** keeps login links on.
- **`login_ready`** is set by every run that starts Odoo, a Start and a restore too, since each writes `odoo.conf`.

### What T-142 needs

- **`schema.d.ts`** has to be generated again: `fileLocks` in a server's facts.
- **`supports.mail`** is true in the cluster, and `supports.loginLinks` follows the cluster's `fileLocks`. When it is false, `loginLinks.reason` says why, without a `code`.
- **`GET …/odoo-users`** can answer 409 `stopped` and `busy` in the cluster, unlike on a server.
- **Reading mail** can answer 503 with a reason worth showing.
- [docs/kubernetes.md](../kubernetes.md)'s "What works" has no logs, shell, metrics, mail or "Log in as" yet.

### Found, not changed

- **For a few seconds after a run that stops Odoo** (a restore, an update, a start), the site can answer 502 until Nginx knows the new pod, though the run has ended. A login link opened then isn't used up: it works again within its 60 seconds.
- **An unmarked Production instance** keeps the mail servers in its own database, and Odoo prefers them to `odoo.conf`. On the usual mail ports they aren't reached, so that mail fails rather than being caught. One on another port can be reached: a server doesn't stop that either.
- **An Ingress controller's own access log** can hold a login link's address. It is the operator's; [docs/kubernetes.md](../kubernetes.md#5-ingress-and-network) says to leave it out.

### Not checked

- An instance really made by an earlier version of Zillsh, only the simulated one.
- The mail of a copy, and of an instance started from a backup, sent and read: they take the same path as the restore that was.
- Failed file locks on a real storage: the API's answers with the fact set by hand.
- An update to Production that fails before Odoo restarts, for the network rule's return: read in the code, not run.
- Several nodes, several pods of one instance (M34), and Odoo versions other than 17.0 in the cluster.
- The runtime image isn't changed, so `odoo-test.sh` wasn't run.
