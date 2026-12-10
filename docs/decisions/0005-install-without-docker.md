# 0005: Installing Zillsh without Docker

Date: 2026-12-10

## Context

Amended decision 0002 shows "Without Docker" in the installer, marked "coming in a later release", and the roadmap puts it next after M12. Decision 0001 runs the control plane in Docker Compose only. This decision says how the control plane runs natively. Odoo already runs natively on the servers Zillsh manages, so nothing changes for managed servers.

## Decision

The owner's answers are marked (owner); the rest are the coordinator's calls, which follow from them.

1. **`install.sh --mode native`** (the "Without Docker" choice) installs the control plane on the host, on Ubuntu 24.04 or 26.04, the releases the Docker path takes.
2. **Pinned upstream packages (owner).** Native mode uses the same versions as Docker mode on every release:
   - Node 26.14.0 from nodejs.org, checked against its published SHA-256
   - PostgreSQL 18 from PostgreSQL's apt repository
   - Redis 8 from Redis' apt repository
   - ansible-core 2.22.1 in a venv, on CPython 3.13 (Docker mode's Python)
     - ansible-core 2.22.1 needs Python 3.13 or later, and Ubuntu 24.04 has 3.12 (found in T-072).
     - So the venv's Python is a CPython 3.13 that uv installs, with both uv and Python pinned to exact versions and checked against their published checksums.
     - It is the same on 24.04 and 26.04, and the system's `python3` isn't used for it.
   - pnpm at the version `package.json` names

   A version changes in its own task, together with the Docker images, as the Platform section of `AGENTS.md` says.
3. **Zillsh's database** is one of two:
   - a PostgreSQL 18 cluster the installer creates
   - the operator's own PostgreSQL, given as a connection URL, which the installer checks before it changes anything

   This is native mode only; Docker mode keeps its bundled container (amended decision 0002, point 4). The installer's cluster is named `zillsh`. It listens on 127.0.0.1 port 5433, so it never collides with the cluster that server bootstrap creates for Odoo on 5432 when "This server" is used. Its password is generated like Docker mode's, and is never printed.
4. **Nginx only (owner).** With a domain, native mode uses Nginx with certbot on the host, as Docker mode's default does. Caddy isn't offered, and `--mode native --proxy caddy` is refused before anything changes. Without a domain, the dashboard listens on the server's address as in Docker mode, with the same warning about plain HTTP.
5. **The mode is chosen once (owner).**
   - A later run upgrades in the mode the first run chose.
   - A run that asks for the other mode is refused before anything changes, with a message that switching means a backup and a fresh install.
   - No migration between modes is built.
6. **How it runs:**
   - **A system user `zillsh`,** never root, runs the API and the dashboard.
   - **Two systemd units,** `zillsh-api` and `zillsh-web`. The API's unit applies pending migrations before it starts, as the Docker image does. The API listens on 127.0.0.1 only. The dashboard forwards `/api` to it, as in Docker mode.
   - **The code** is in `/opt/zillsh`, as today. It is built on the server, with the lockfile frozen.
   - **The secrets** (`ZILL_SECRET_KEY`, the database password) go in `/etc/zillsh/zillsh.env`, readable by root and the `zillsh` group only. They are never printed or logged, and never put on a command line.
   - **Redis** is installed with the same settings as Docker mode's: append-only, and never evicting a job.
7. **Upgrades:** running the installer again fetches the chosen ref, rebuilds, migrates and restarts both units. It keeps the env file, the database and Redis' data, as Docker mode's rerun does.
8. **"This server"** works in native mode. The API reaches the host at 127.0.0.1, and root's `authorized_keys` accepts the key only `from="127.0.0.1,::1"`. The API reads that host from `ZILL_THIS_SERVER_HOST` (default `host.docker.internal`, Docker mode's).

## Consequences

- **Decision 0001's "Docker Compose for the control plane only" is amended:** Docker Compose stays the development setup and the default install, and native is the second install path. Development stays Docker only.
- **The installer's mode question** drops "coming in a later release".
- **New work, milestone M13** (see the roadmap and [tasks](../tasks/README.md)):
  - T-072 (api): the API runs outside Docker
  - T-073 (platform): the installer's native path, its test and the docs
- **Server requirements for native mode:** building the apps on the server needs about 2 GB of memory. The README says so, and the installer warns below it.
