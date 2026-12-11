---
id: T-080
title: The bootstrap starts and checks Postgres's own cluster unit
area: ansible
status: done
depends_on: [T-078]
---

# T-080: The bootstrap starts and checks Postgres's own cluster unit

## Goal

A server whose Postgres cluster can't start fails its bootstrap, with the reason. Today it's marked ready, and its first instance fails at "Create the instance's Postgres role" with `connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: No such file or directory`.

## Context

- **The owner's machine (2026-12-11):**
  - `pg_lsclusters` showed `18 main 5432 down`.
  - Its log said `FATAL: could not load server certificate file "/etc/ssl/certs/ssl-cert-snakeoil.pem": no start line`: Ubuntu's snakeoil certificate was broken.
  - The bootstrap still succeeded.
- **The cause in Zillsh:** the role `infra/ansible/roles/postgres/tasks/main.yml` keeps the unit `postgresql` started. On Ubuntu that unit is only an umbrella, running `/bin/true`, so it always succeeds. The cluster itself is the unit `postgresql@<version>-main`.
- **The role already works out `<version>`** from the `postgresql` package, and creates `main` on 5432 when the package didn't. That covers the native installer's PGDG cluster `zillsh` on 5433 on "This server".
- `docs/architecture/server-layout.md` and `docs/architecture/playbook-contract.md`, which the ansible area owns.

## Deliverables

1. **The role starts and enables `postgresql@<version>-main`,** not only the umbrella unit. It keeps the umbrella enabled too, as Ubuntu expects.
2. **The role ends with a connection check:** as `postgres`, `psql -c 'select 1'` through the Unix socket of port 5432, retried for a few seconds while the cluster comes up.
   - **If it fails,** the task fails with a plain message: "Postgres's cluster main (<version>) on port 5432 doesn't start." It's followed by the last 20 lines of `/var/log/postgresql/postgresql-<version>-main.log`.
   - **Nothing secret is printed:** the log holds no secrets, but print only those lines.
3. **`server-layout.md`** says the cluster unit is checked.

## Acceptance criteria

1. `ansible-lint` passes (production profile).
2. **The broken case, by hand on the test server (24.04):**
   - Empty the snakeoil certificate (`: > /etc/ssl/certs/ssl-cert-snakeoil.pem`) and stop the cluster.
   - Then run `server_bootstrap.yml`: it fails at the new check, with the message and the log's lines, including "could not load server certificate file".
   - Restore the certificate (`make-ssl-cert generate-default-snakeoil --force-overwrite`) and run it again: it passes, and `pg_lsclusters` shows `main` online.
   - Paste both outputs, trimmed, into the Notes.
3. **`server-bootstrap.spec.ts` passes once on 24.04, then once on 26.04** (`ZILL_TESTSERVER_UBUNTU=resolute-20261123` in the worktree's `.env`, then rebuild the test server). Both runs are on a fresh test server, after all the work is done.

## Out of scope

- Changing Postgres's settings, `ssl` included. The owner hasn't decided on that.
- Repairing the snakeoil certificate automatically.

## Notes

### What was built

- **`roles/postgres/tasks/main.yml`,** after "Keep Postgres running" (the umbrella, still started and enabled), one block:
  - "Keep Postgres's cluster main running": `systemd_service` on `postgresql@<version>-main`, started and enabled. Enabling links it into `multi-user.target.wants`; `systemctl is-enabled` says `enabled`.
  - "Check Postgres's cluster main answers on port 5432": as `postgres`, `psql --host=/var/run/postgresql --port=5432 --no-psqlrc --tuples-only --command='select 1'`, retried 5 times, 2 seconds apart.
  - **Rescue:** "Read the cluster's last log lines" (`tail --lines=20` of `/var/log/postgresql/postgresql-<version>-main.log`), then "Report that Postgres's cluster main doesn't start", a `fail` whose `msg` is a list of lines, the way "Odoo did not answer on port …" is. The engine's `runError` joins them.
- **`roles/postgres/vars/main.yml`** (new): `postgres_version`, worked out from the `postgresql` package as before (it was a task-level var of "Create the cluster main on port 5432"), and `postgres_log`.
- **Docs:**
  - `server-layout.md`: the Postgres row names the cluster's unit, and a new "Postgres's cluster is checked" section says why the umbrella proves nothing, what the bootstrap checks and how it fails.
  - `playbook-contract.md`: one sentence under `server_bootstrap` naming the new failure message, beside the sudo check's. No variable or result field changed.
- Postgres's settings are untouched, `ssl` included.

### Criteria

All on this Mac's Docker Desktop (arm64), project `t-080`, times in UTC on 2026-12-11. `run-on-testserver.sh` is `dc run --rm -T dev infra/ansible/run-on-testserver.sh`.

1. **`ansible-lint`:** `dc run --rm -T dev ansible-lint infra/ansible`, about 18:07, after the last change to `infra/ansible`, 17 s: "Passed: 0 failure(s), 0 warning(s) in 56 files processed of 64 encountered. Last profile that met the validation criteria was 'production'." **Pass.**
2. **The broken case, by hand, on a fresh 24.04 test server** (Ubuntu 24.04.5 LTS, Postgres 16). **Pass.**
   - **First bootstrap,** to have a server: 18:08:42 to 18:14:38, 356 s, exit 0, `ok=58 changed=33`.
   - **Second bootstrap:** 18:14:46 to 18:15:13, 27 s, exit 0, `ok=39 changed=0 skipped=17`. Both new tasks `ok`.
   - **Broken:** `: > /etc/ssl/certs/ssl-cert-snakeoil.pem`, `systemctl stop postgresql@16-main`; `pg_lsclusters` showed `16 main 5432 down`.
   - **The bootstrap on it:** 18:15:22 to 18:15:31, 9 s, exit 2. Trimmed:

     ```
     TASK [postgres : Keep Postgres running] ****************************************
     ok: [testserver]

     TASK [postgres : Keep Postgres's cluster main running] *************************
     fatal: [testserver]: FAILED! => {"changed": false, "msg": "Unable to start service postgresql@16-main: Job for postgresql@16-main.service failed because the service did not take the steps required by its unit configuration.\nSee \"systemctl status postgresql@16-main.service\" and \"journalctl -xeu postgresql@16-main.service\" for details.\n"}

     TASK [postgres : Read the cluster's last log lines] ****************************
     ok: [testserver]

     TASK [postgres : Report that Postgres's cluster main doesn't start] ************
     fatal: [testserver]: FAILED! => {"changed": false, "msg": [
       "Postgres's cluster main (16) on port 5432 doesn't start.",
       "The last lines of /var/log/postgresql/postgresql-16-main.log:",
       "2026-12-11 18:09:38.793 UTC [5201] LOG:  starting PostgreSQL 16.16 (Ubuntu 16.16-0ubuntu0.24.04.1) on aarch64-unknown-linux-gnu, …",
       … 12 lines of the earlier start, a checkpoint and the stop at 18:15:18 …
       "2026-12-11 18:15:18.103 UTC [5201] LOG:  database system is shut down",
       "2026-12-11 18:15:31.030 UTC [11081] FATAL:  could not load server certificate file \"/etc/ssl/certs/ssl-cert-snakeoil.pem\": no start line",
       "2026-12-11 18:15:31.030 UTC [11081] LOG:  database system is shut down",
       "pg_ctl: could not start server",
       "Examine the log output."]}

     PLAY RECAP *********************************************************************
     testserver : ok=15 changed=0 unreachable=0 failed=1 skipped=0 rescued=1 ignored=0
     ```

     (The `msg` list is on one line in Ansible's output; it is broken here for reading. 20 log lines in all.)
   - **Restored:** `make-ssl-cert generate-default-snakeoil --force-overwrite` (the file starts `-----BEGIN CERTIFICATE-----` again; the cluster still `down`).
   - **The bootstrap again:** 18:15:43 to 18:16:12, 29 s, exit 0. Trimmed:

     ```
     TASK [postgres : Keep Postgres running] ****************************************
     ok: [testserver]
     TASK [postgres : Keep Postgres's cluster main running] *************************
     changed: [testserver]
     TASK [postgres : Check Postgres's cluster main answers on port 5432] ***********
     ok: [testserver]
     PLAY RECAP *********************************************************************
     testserver : ok=39 changed=1 unreachable=0 failed=0 skipped=17 rescued=0 ignored=0

     $ pg_lsclusters
     Ver Cluster Port Status Owner    Data directory              Log file
     16  main    5432 online postgres /var/lib/postgresql/16/main /var/log/postgresql/postgresql-16-main.log
     ```

     The one change is the cluster's start.
3. **`server-bootstrap.spec.ts`,** `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run src/engine/processors/server-bootstrap.spec.ts'`, each on a fresh test server (`dc rm -sf testserver`, then `dc up -d --wait testserver`). **Pass, on both.**
   - **24.04, first try: failed,** 18:17:45 to 18:21:29, exit 1, 1 failed and 4 passed. "processes a queued job" ended `failed`: its bootstrap stopped at "Download wkhtmltopdf 0.12.6.1-3" with "failed to create temporary content file: The read operation timed out", a download from GitHub that timed out. Every Postgres task before it was `ok` or `changed`, the new check included.
   - **24.04, rerun on a fresh server:** 18:22:59 to 18:26:46, exit 0: **Test Files 1 passed (1), Tests 5 passed (5),** 224.95 s; "processes a queued job" 220.9 s. Afterwards `pg_lsclusters` showed `16 main` online and `postgresql@16-main` enabled.
   - **26.04:** `ZILL_TESTSERVER_UBUNTU=resolute-20261123` in the worktree's `.env`, `dc up -d --build --wait testserver`, 18:26:57 to 18:27:05: Ubuntu 26.04.1 LTS. The spec 18:27:10 to 18:30:26, exit 0: **Test Files 1 passed (1), Tests 5 passed (5),** 194.97 s; "processes a queued job" 191.1 s. Its run's log shows both new tasks passing, and afterwards `pg_lsclusters` showed `18 main` online, `postgresql@18-main` enabled and active.

### Small decisions

1. **The start and the check share one rescue,** so whichever fails, the message is the same. On 24.04 with the broken certificate, systemd's start already fails: the unit ignores `pg_ctlcluster`'s exit (`ExecStart=-…`), but the PID file never appears. So the psql check didn't run there, and the rescue reported. The check covers a unit that is active while the cluster doesn't answer on the socket.
2. **The message:** its first line is the task's text, "Postgres's cluster main (16) on port 5432 doesn't start.", then "The last lines of <log>:" and the lines. If the log can't be read, only the first line.
3. **About 10 seconds of retries** (5 × 2 s) for "a few seconds". A healthy cluster answers on the first try, so a working bootstrap waits for nothing.
4. **psql names the socket and the port,** so the choice doesn't depend on pg_wrapper's default cluster, which on "This server" without Docker could be the installer's `zillsh` on 5433.
5. **The contract got one sentence,** though only `server-layout.md` was asked for: it lists the sudo check's message, and this is the bootstrap's second message of that kind.
6. **The `remote_tmp` warning** ("Module remote_tmp /var/lib/postgresql/.ansible/tmp did not exist and was created …") now shows once in a fresh bootstrap's log, since the check is the first task run as `postgres`. Before, a server's first deploy showed it. It is harmless and I left it.
7. **Status:** set to `in_progress` at the start, as the coordinator asked, although the protocol lists only `todo` and `done`.

### Follow-ups

- **Downloads in the bootstrap could retry on a timeout** (wkhtmltopdf, uv, Mailpit, rclone): the first 24.04 spec run failed on one, with nothing wrong on the server.
- **Cleanup:** the `t-080` Compose project is taken down with `down -v`, and the worktree's `.env` is back to the two port lines. The owner's `zill` stack was never touched.
