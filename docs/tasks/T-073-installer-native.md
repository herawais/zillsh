---
id: T-073
title: The installer's native path
area: platform
status: todo
depends_on: [T-072]
---

# T-073: The installer's native path

## Goal

`install.sh --mode native`, the "Without Docker" choice, installs a working Zillsh on a fresh Ubuntu 24.04 or 26.04 server with no Docker. It has the same questions, flags, setup link, upgrades and "This server" as Docker mode.

## Context

- [Decision 0005](../decisions/0005-install-without-docker.md): every point is a requirement here.
- Amended [decision 0002](../decisions/0002-installer-and-setup-token.md): the questions, flags, setup token, public address and later-run changes.
- `install.sh` (`ask_mode` says "coming in a later release" today) and `compose.prod.yml`: what Docker mode sets up, which native mode must match.
- `infra/docker/installer-test.sh`, `installer-test.Dockerfile` and their Notes in T-051, T-055, T-056 and T-063: the cases and the traps they hit.
- T-072's Notes and `docs/api/README.md`'s "Running the API": the API's `HOST`, `ZILL_THIS_SERVER_HOST` and `migrate`, the engine paths it checked, and what the native unit must set: the `zillsh` home under `/var/lib/zillsh`, `PATH`, `TMPDIR`, a `/opt/zillsh` that isn't world-writable, and the env file loaded without secrets on a command line.

## Deliverables

1. **Packages, pinned as decision 0005 says:**
   - Node 26.14.0 from nodejs.org, its SHA-256 checked, for amd64 and arm64
   - pnpm at the version `package.json` names
   - PostgreSQL 18 from apt.postgresql.org
   - Redis 8 from packages.redis.io
   - ansible-core 2.22.1 in a venv, with the SSH client
     - The venv runs on a CPython 3.13 that uv installs, both pinned to exact versions with their checksums checked, on 24.04 and 26.04 alike.
     - ansible-core 2.22.1 needs Python 3.13 or later, and 24.04's `python3` is 3.12: T-072 found this, and decision 0005 records it.

   Check that both apt repositories publish packages for `noble` and `resolute`, on amd64 and arm64. If either doesn't, stop and report to the coordinator with what you found, before working around it.
2. **The database question** (native mode only): "the installer's PostgreSQL" (default) or "your own" (`--database-url`).
   - **Your own:** the URL is checked by connecting before anything changes, and it is stored only in the env file.
   - **The installer's:** a cluster `zillsh` on 127.0.0.1:5433, with a generated password and a database and role `zill`.
3. **The `zillsh` user and the layout:**
   - the code in `/opt/zillsh`, built as `zillsh` with the lockfile frozen
   - `/etc/zillsh/zillsh.env` with mode 0640 and owner `root:zillsh`, holding `NODE_ENV=production`, `DATABASE_URL`, `REDIS_URL`, `ZILL_SECRET_KEY`, `ZILL_PUBLIC_URL`, `HOST=127.0.0.1`, `PORT`, `ZILL_ANSIBLE_DIR` and `ZILL_THIS_SERVER_HOST`
   - no secret printed, logged, or put on a command line
4. **systemd units:**
   - **`zillsh-api`** runs `migrate` first, then the API on 127.0.0.1 at its own port.
   - **`zillsh-web`** runs `next start`, with `ZILL_API_URL` pointing at that port, and binds as Docker mode's dashboard does.
   - Both run as `zillsh`, restart on failure, and start at boot.
   - The installer waits until both answer, as it waits for Docker's health checks.
5. **The proxy:**
   - With a domain: Nginx and certbot, as Docker mode's Nginx path does.
   - `--proxy caddy` with native mode is refused before anything changes.
   - Without a domain: the dashboard on the server's address, with today's warning.
6. **Mode chosen once:**
   - The first run records the mode.
   - A later run with the other mode is refused before anything changes, with the message decision 0005 gives.
   - A later run in the same mode upgrades: it fetches the ref, rebuilds as `zillsh`, restarts both units (`migrate` runs first), and keeps the env file and data.
7. **The setup link:** printed on a fresh install from `node dist/cli.js setup-token` run as `zillsh`, and on a rerun while no account exists, as in Docker mode.
8. **"This server"** with native mode:
   - `this-server-key` runs as `zillsh`.
   - root's `authorized_keys` takes the key `from="127.0.0.1,::1"`.
   - `ZILL_THIS_SERVER_HOST=127.0.0.1`.
   - `--no-this-server` removes it, as in Docker mode.
9. **The mode question** offers "Without Docker" as a real choice. It warns, and asks to confirm, below 2 GB of memory.
10. **Docs:**
    - the README's Install section covers native mode and its requirements
    - `--help` and the root `AGENTS.md` describe the new flags
11. **The installer test** gets native cases, in fresh containers like the existing ones:
    - **a fresh install** with the installer's PostgreSQL. Then:
      - log in through the setup link
      - add the test server and bootstrap it, from the dashboard or the API
      - check the units, the env file's mode, and that the API listens on 127.0.0.1 only
    - **a rerun** that upgrades and keeps the data and secrets byte for byte
    - **your own PostgreSQL**, by URL
    - **a domain with Nginx,** as far as the existing Nginx case goes without a real certificate
    - **Caddy refused,** and **a mode switch refused,** each before anything changes
    - **"This server"** added and bootstrapped to Ready, with Odoo's cluster on 5432 beside Zillsh's on 5433
    - **Ubuntu 26.04** for the fresh install case, as T-063 did

## Acceptance criteria

1. **shellcheck passes** on `install.sh` and the installer test.
2. **The full installer test passes once, Docker and native cases together,** on 24.04, with timings in Notes. Then the native fresh-install case passes on 26.04. If a case fails, fix it and rerun only that case.
3. **Docker mode is unchanged:** its existing cases pass in that same run, with no case edited except for the new mode question.
4. `dc config` still passes for both compose files.

## Out of scope

- Switching an install between modes.
- Caddy in native mode.
- Running Odoo on this host beyond what "This server" already does.

## Notes
