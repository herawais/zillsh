---
id: T-080
title: The bootstrap starts and checks Postgres's own cluster unit
area: ansible
status: in_progress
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
