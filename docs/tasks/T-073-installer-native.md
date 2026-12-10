---
id: T-073
title: The installer's native path
area: platform
status: done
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

### Case 20's two bugs, found by the test and fixed after review

Before review, every installer test case passed except case 20 ("This server" without Docker). Its bootstrap failed because of two problems that only native mode exposes: one in the engine, one in the ansible area. Neither could be fixed from `install.sh` without changing what the task settles (`ZILL_THIS_SERVER_HOST=127.0.0.1`, and the installer's cluster as a `postgresql-common` cluster), so I left the status at `todo` and reported them. The coordinator then let me fix both in this branch. Case 20 passed after that: see "After review" at the end.

1. **Engine (`apps/api/src/engine/ansible/ansible-runner.ts`): the inventory host must not be named `127.0.0.1`.**
   - The runner names the inventory host after `target.host`, and Ansible treats a host named `127.0.0.1`, `localhost` or `::1` as its localhost. So every `delegate_to: localhost` task (six in the playbooks, including "Write the result for the engine") reuses that host's SSH settings. Those tasks run over SSH as root at 127.0.0.1, not locally as `zillsh`.
   - The bootstrap ran all its tasks on the container (ok=51), then failed: "Destination directory /tmp/zill-run-1hpjpk does not exist". That run folder is in the API's `PrivateTmp`, which root's SSH session doesn't see. Even without `PrivateTmp`, `result.json` would be root's, mode 0600, and unreadable by the API.
   - I checked this with the dev image's ansible-core 2.22.1:
     - a host named `127.0.0.1` gave `fatal: [127.0.0.1 -> localhost]: UNREACHABLE! … via ssh`
     - the same host named `server`, with `ansible_host: 127.0.0.1`, gave `ok: [server -> localhost]`
   - Fix: give the host a constant inventory name (for example `server`) and keep `ansible_host: target.host`. No playbook uses `inventory_hostname`. The `known_hosts` line keeps `target.host`, which is what `ssh` matches.
   - Docker mode never hit this, because there the host is `host.docker.internal`.
2. **Ansible (`roles/postgres`): create the version's `main` cluster when the package didn't.**
   - `postgresql-18` from PGDG brings PGDG's `postgresql-common` (297 at the time of the run). Its postinst creates `main` only when no cluster of any version exists ("Skip if any other cluster already exists"). Ubuntu's own `postgresql-common` (257) checked per version.
   - With the installer's `18/zillsh` present, the bootstrap's `postgresql-16` (24.04) installs with no `16/main`, so nothing listens on 5432. Case 20 saw only `18 zillsh 5433 online`. I reproduced this in a plain `ubuntu:noble` container: PGDG's `postgresql-18`, `pg_dropcluster 18 main`, `pg_createcluster 18 zillsh --port 5433`, then `apt-get install postgresql`.
   - The PGDG metapackage pin works: the bootstrap got Ubuntu's `postgresql` (16+257build1.1) with `postgresql-16` from PGDG.
   - Fix: after "Install Postgres", run `pg_createcluster <version> main --start` (version from the installed `postgresql` package) when `/etc/postgresql/<version>/main` is missing. This also covers 26.04 later, where Ubuntu's `postgresql` is 18, already installed by Zillsh, with `main` dropped.

Everything else in case 20 passes:
- the native install's checks
- the `from="127.0.0.1,::1"` key line and `ZILL_THIS_SERVER_HOST=127.0.0.1`
- adding the server (host 127.0.0.1, root, bootstrapping)
- Zillsh's units staying up during the bootstrap
- the key replaced on a rerun, and removed by `--no-this-server`

### What was built

- **`install.sh --mode native`** (the "Without Docker" choice), in functions beside the Docker ones, in the section "Without Docker (decision 0005)". The script is not forked: the questions, flags, setup link, later-run changes and "This server" are shared, and each place that differs branches on `$mode`.
  - **Packages:** Node and pnpm, ansible-core in a venv, Redis 8 from packages.redis.io, and PostgreSQL 18 from PGDG unless `--database-url` names the operator's own. The pinned versions are below.
  - **The database question** (native only, after the mode question): the installer's PostgreSQL (default) or your own. Your own URL is read without echo, or given with `--database-url`, and checked by logging in before anything changes. The check uses the system's `python3 -I` with a small PostgreSQL startup script: TLS as `sslmode` asks, then cleartext, MD5 or SCRAM-SHA-256. On failure it prints the server's reason and "Nothing was changed." The installer's database is the cluster `zillsh` on 127.0.0.1:5433, with role and database `zill` and a generated password. The password reaches `psql` on its standard input.
  - **The layout:**
    - The `zillsh` system user, with its home in `/var/lib/zillsh` (0750) and `nologin`.
    - `/opt/zillsh` is zillsh's, cloned and built as zillsh with `pnpm install --frozen-lockfile`.
    - `/etc/zillsh` is 0750 `root:zillsh`, and `/etc/zillsh/zillsh.env` is 0640 `root:zillsh`. It holds every key the task lists, `NODE_ENV=production` first, then the installer's answers (`ZILL_DATABASE`, `ZILL_DOMAIN`, `ZILL_PROXY`, `ZILL_LETSENCRYPT_EMAIL`, `ZILL_WEB_BIND`, `ZILL_THIS_SERVER`).
  - **The units:**
    - `zillsh-api`: `ExecStartPre=node dist/cli.js migrate`, then `dist/main.js` on 127.0.0.1:3001. It has the `EnvironmentFile`, `PATH` (venv, Node, `/usr/bin:/bin`), `Restart=on-failure`, `NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=strict` and `ReadWritePaths=/var/lib/zillsh`. It comes after Redis, and after the installer's cluster when there is one.
    - `zillsh-web`: `next start -H <bind> -p 3000`, the bind as Docker's `ZILL_WEB_BIND` (0.0.0.0 without a domain, 127.0.0.1 with one), and `ZILL_API_URL=http://127.0.0.1:3001`.
    - Both run as zillsh, restart on failure and are enabled. The installer waits for the API's `/health`, then for the dashboard, as Docker mode waits for its health checks.
  - **The proxy:** with a domain, the same `setup_nginx` and certbot as Docker mode. `--proxy caddy` with native is refused in `check_mode`, before anything changes. Native asks no proxy question.
  - **Mode chosen once:** the settings file names the mode, `/etc/zillsh/zillsh.env` for native and `/opt/zillsh/.env` for Docker. A later run with the other `--mode` dies with decision 0005's message ("…the mode is chosen once: the installer doesn't switch it. To run Zillsh with Docker, back up its data and install it afresh. Nothing was changed."). A same-mode run upgrades: fetch as zillsh, rebuild, restart both units (migrate first), keeping the env file and data.
  - **The CLI** (`setup-token`, `this-server-key`) runs as zillsh through `runuser`, in a subshell that clears root's environment and exports the env file's `KEY=VALUE` lines. No value is ever an argument, so none shows in `ps` or the journal.
  - **"This server":** the key line has `from="127.0.0.1,::1"`, and `ZILL_THIS_SERVER_HOST=127.0.0.1`. `--no-this-server` removes it, as in Docker mode.
  - **The mode question** offers "2) Without Docker: systemd services, built on this server". Below 1800 MiB of `MemTotal` it warns, and with a terminal asks "Install without Docker anyway? [y/N]".
  - **`--help`** describes `--mode native`, `--database-url` and Caddy being Docker-only.
- **The installer test:** case 3 was rewritten (see below) and cases 17 to 21 are new.
- **Docs:** the README's Install section, with a new "Without Docker" subsection, and the root `AGENTS.md`'s Platform section.

### Pinned versions

| What | Version | Checked against |
|---|---|---|
| Node | 26.14.0 | `SHASUMS256.txt` on nodejs.org, the linux-x64 and linux-arm64 `.tar.gz` |
| uv | 0.13.13 (the version the ansible uv role installs) | the release's `.sha256` files, x86_64 and aarch64 |
| CPython | 3.13.18, python-build-standalone release 20261201, `install_only_stripped` | the release's `SHA256SUMS`. uv installs it from a local mirror of the checked file, and checks its own embedded hash too |
| ansible-core | 2.22.1 | pip from PyPI, in the venv `/usr/local/lib/zillsh/ansible` |
| pnpm | 12.26.0, read from `package.json`'s `packageManager` | npm |
| PostgreSQL | 18 (18.7 from PGDG in the runs) | apt, PGDG's signing key |
| Redis | 8 (`Pin: version 6:8.*`, 8.12.2 in the runs) | apt, packages.redis.io's signing key |

Both apt repositories publish for `noble` and `resolute`, on amd64 and arm64. This was checked before building, so no workaround was needed.

### Small decisions (mine)

- **Ports:**
  - The API is on 127.0.0.1:3001, which Docker mode doesn't use on the host.
  - The installer's cluster is on 5433, as decision 0005 says.
  - A first native run refuses to start if 3000, 3001 or (with the installer's database) 5433 is taken, using `ss` and naming the program.
- **Tools in `/usr/local/lib/zillsh`:** `node/`, `python/` and the venv `ansible/`, all root's and not on the system's `PATH`. Units and the CLI get an explicit `PATH`. A rerun keeps each tool whose version already matches and replaces the rest.
- **Redis has a password.** Without Docker, every local user reaches 127.0.0.1:6379, including the Odoo instances' users when "This server" is used. So `REDIS_URL` is `redis://:<64 hex>@127.0.0.1:6379`. Redis' settings come from `/etc/redis/zillsh.conf` (0640 `root:redis`: `appendonly yes`, `maxmemory-policy noeviction`, `requirepass`). That file is included by a systemd drop-in that adds `--include`, so the package's conffile is never edited and dpkg never prompts.
- **PGDG doesn't take over Ubuntu's PostgreSQL.** An apt preference at -1 keeps PGDG's `postgresql`, `postgresql-client`, `postgresql-contrib` and `postgresql-doc` metapackages away. So a bootstrap of "This server" installs the PostgreSQL Ubuntu's `postgresql` names (16 on 24.04), as on any server. `postgresql-18` and the shared `postgresql-common` and `libpq5` still come from PGDG, which keeps `libpq-dev` (odoo_deps) installable.
- **`18/main` is dropped** when installing `postgresql-18` creates it, so 5432 stays free for a bootstrap. A `18/main` that was there before is left alone.
- **The memory threshold is 1800 MiB of `MemTotal`,** since a "2 GB" server reports about 1.9 GiB. Under `--yes` or without a terminal it only warns, as `--yes` means "don't ask".
- **The database URL check** uses the system's `python3 -I` with no package (Ubuntu Server ships it), because nothing may be installed before the check. With the database URL in it, `--database-url` is the one flag that holds a secret on a command line. That is the task's flag, so the README points to the question, which reads the URL without echo.
- **The CLI as zillsh:** `runuser` with only the env file's values, not `systemd-run --pipe`. That would need the system bus, and the dry run showed it failing in the installer-test container ("Failed to connect to bus"). The file has only `KEY=VALUE` lines the installer wrote, which read the same in bash as in systemd's parser.
- **Unit hardening:** `NoNewPrivileges`, `PrivateTmp` and `ProtectSystem=strict`, with `ReadWritePaths=/var/lib/zillsh` for the API (Ansible's `~/.ansible`, per T-072's audit). `/opt/zillsh` is read-only to the units, as `.next` is read-only in Docker mode's image. `TMPDIR` is unset, as T-072 advises.
- **`ZILL_DATABASE=installer|own`** in the env file records the answer, so a rerun knows whether to manage the cluster. A rerun with a different `--database-url` is refused: changing the database isn't something the installer does.
- **apt sources:** a repository is added only if no apt source names its host yet, so a server that already has PGDG or packages.redis.io keeps its own source.
- **zillsh owns `/opt/zillsh`,** so the clone, `git fetch` and the build need no root. Nothing in it is world-writable (case 17 checks this), which Ansible needs for its `ansible.cfg`.
- **`libatomic1`** is installed with `openssh-client`: Node 26's official binary links `libatomic.so.1`, which a minimal Ubuntu lacks. `install_node` checks the unpacked Node runs and stops with the log otherwise.
- **Redis is started on every run** (`systemctl enable --now`), since Redis' own package leaves `redis-server` stopped.

### Follow-ups

- **Done after review:** the two fixes in the section on case 20's bugs. The postgres role's fix also covers 26.04 once the roles take it (T-064). There, Ubuntu's `postgresql` is 18, which Zillsh has already installed with its `main` dropped.
- **Settled after review:** a server that already has Ubuntu's own `redis-server` (7.x) keeps it, because `apt_install` installs only missing packages. The coordinator accepted that. The README says so, and Zillsh's settings apply to it (see "After review").
- **platform:** a native rerun as root reads `/opt/zillsh`'s git state through `zgit` (git as zillsh). An operator running `git -C /opt/zillsh status` as root gets git's "dubious ownership" message. The README could name `sudo -u zillsh git -C /opt/zillsh …`.

### Acceptance criteria

1. **shellcheck passes:** `docker compose -f compose.dev.yml run --rm --no-deps -T dev sh -c 'bash -n install.sh && shellcheck install.sh infra/docker/installer-test.sh'` printed nothing and exited 0, after the last change. Case 9 ran it again in the full run: ok, 1 s.
2. **The full installer test:**
   - **Full run, 24.04** (`ubuntu:noble-20261120.1`): `caffeinate -i infra/docker/installer-test.sh`, 1536 s. Cases 9, 3, 8, 1, 2, 4 to 7, 10 to 16 and 21 passed: 121 checks, 0 failures. Case 17 then failed: Node 26 couldn't start (`libatomic.so.1: cannot open shared object file`), so pnpm couldn't install. The test also ended there with exit 7: a failed native install ran on into `curl` calls under `set -e`. Cases 18, 19 and 20 never ran.
   - **Fixes:**
     - `436c997`: install `libatomic1`, check Node runs after unpacking, and `enable --now` Redis on every run
     - `3ccf5de`: a failed native install ends only its case, and the `pg_lsclusters` listings sit in a function. macOS's bash 3.2 split them inside `"$(…)"`
   - **Rerun of the cases that failed or never ran, 24.04:** `caffeinate -i infra/docker/installer-test.sh 17 18 19 20`, 1585 s, "3 check(s) failed". Cases 17, 18 and 19 passed. Case 20 failed three checks, all from the bootstrap problems above:
     - "its bootstrap reaches Ready" (got: failed)
     - "Odoo's PostgreSQL, main, on 5432 and Zillsh's, zillsh, on 5433, both online" (got: `18 zillsh 5433 online`)
     - "the bootstrap's PostgreSQL is the one Ubuntu's postgresql names" (got: nothing, since no result was written)
   - **26.04** (`ubuntu:resolute-20261123`, 26.04.1 LTS): `ZILL_TESTSERVER_UBUNTU=resolute-20261123 caffeinate -i infra/docker/installer-test.sh 17`, 380 s: "All checks passed", 32 of 32. The test server's bootstrap failed at the roles' release check, as expected on 26.04, and the case checks that it did.
   - **Case 20 after review,** with the engine and postgres role fixes: `caffeinate -i infra/docker/installer-test.sh 20`, 321 s: "All checks passed", 31 of 31. Every case of the installer test has now passed on 24.04, the Docker and native ones together, and the native fresh install on 26.04.
3. **Docker mode is unchanged:**
   - Every Docker case passed in the full run: 1, 2, 4 to 16, plus 8 and 9.
   - The only existing case edited is case 3, which was the mode question's "comes in a later release" case. It now checks that flags not fitting the mode are refused. Case 21 is new.
   - `git diff main -- infra/docker/installer-test.sh` touches only the header comment, case 3 and the default order. The rest is additions.
4. **`dc config`:** `docker compose -f compose.dev.yml config -q` and `env POSTGRES_PASSWORD=x ZILL_SECRET_KEY=x ZILL_PUBLIC_URL=http://x docker compose -f compose.prod.yml config -q` both exited 0. Case 9 also checks `compose.prod.yml` with and without the caddy profile: ok.

### Cases and times

| Case | What | Release | Time | Result |
|---|---|---|---|---|
| 9 | static checks | 24.04 | 1 s | pass |
| 3 | `--mode native --proxy caddy` and `--mode docker --database-url` refused, nothing installed | 24.04 | 6 s | pass |
| 8 | another host | 24.04 | 0 s | pass |
| 1 | default, unattended (cold) | 24.04 | 289 s | pass |
| 2 | the questions, through a terminal | 24.04 | 51 s | pass |
| 4 | a second run after the account exists | 24.04 | 57 s | pass |
| 5 | two runs before any account | 24.04 | 50 s | pass |
| 6 | a domain with Nginx | 24.04 | 64 s | pass |
| 7 | a domain with Caddy | 24.04 | 113 s | pass |
| 10 | a private address, the public one from the lookup | 24.04 | 47 s | pass |
| 11 | the lookup fails | 24.04 | 52 s | pass |
| 12 | `--address` | 24.04 | 49 s | pass |
| 13 | a bare address, then a domain with Nginx | 24.04 | 81 s | pass |
| 14 | Nginx to Caddy and back | 24.04 | 107 s | pass |
| 15 | an interactive later run answering "n" | 24.04 | 47 s | pass |
| 16 | "This server" with Docker, to Ready | 24.04 | 243 s | pass |
| 21 | a Docker install refuses `--mode native` | 24.04 | 51 s | pass |
| 17 | native: fresh install, test server bootstrapped to Ready (265 s), rerun byte for byte, Docker refused | 24.04 | 512 s | pass, 32 of 32 (after `436c997`; failed in the full run) |
| 18 | native with your own PostgreSQL: a wrong password refused before changes, then installed | 24.04 | 131 s | pass, 17 of 17 |
| 19 | native with a domain and Nginx | 24.04 | 325 s | pass, 16 of 16 |
| 20 | native "This server" | 24.04 | 611 s | **fail**, 28 of 31, before review: the bootstrap, see the section on case 20's bugs |
| 20 | native "This server", after the two fixes: Ready in 150 s, `16 main 5432` and `18 zillsh 5433` online | 24.04 | 317 s | pass, 31 of 31 |
| 17 | native fresh install | 26.04 | 343 s | pass, 32 of 32 |

A native first install took about 5 to 6 minutes in the test container, most of it installing ansible-core (2 to 4 minutes of pip downloads). The build itself took about 35 s. A native rerun took about 10 s.

### After review

The coordinator reviewed the work, let me fix both of case 20's bugs in this branch as part of T-073, and accepted my small decisions: the Redis password, the PGDG metapackage pin, the 1800 MiB warning, `runuser`, the units' hardening, and the API on 127.0.0.1:3001.

- **Engine** (`9c822a9`):
  - `ansible-runner.ts` builds the inventory in an exported `inventory()`. Its one host is always named `server` (`INVENTORY_HOST`), with the address in `ansible_host`.
  - A unit test checks that a server at 127.0.0.1 gets the name `server` and `ansible_host: 127.0.0.1`, with the key and `known_hosts` paths in the run folder.
  - Nothing else reads the inventory name:
    - No playbook or role uses `inventory_hostname`, `hostvars`, `groups[…]` or `run_once`.
    - Every `delegate_to` is `localhost`, one per playbook.
    - The log parsers (`run-error.ts`'s `fatal: \[[^\]]*\]`, `current-step.ts`'s `TASK [`) match any host name. Only sample lines in three specs say `[testserver]`.
  - Run logs now say `ok: [server]` where they showed the address.
  - `docs/architecture/playbook-contract.md` names the host and says why.
- **Ansible** (`b661817`):
  - The postgres role reads the Ubuntu `postgresql` package's version with `dpkg-query`.
  - It then runs `pg_createcluster <version> main --port 5432 --start`, with `creates: /etc/postgresql/<version>/main`, so it is skipped wherever `main` exists. The port is explicit because instances reach `main` over the unix socket of port 5432: a taken port fails the bootstrap instead of moving `main`.
  - `docs/architecture/server-layout.md`'s Postgres row says so.
- **Installer** (`2982de0`):
  - The coordinator asked for the README to say an existing Ubuntu Redis 7 stays. Before writing that, I checked it would work, and it didn't: Ubuntu's `redis-server` unit is `Type=notify` and passes `--supervised systemd --daemonize no`, because its `redis.conf` says `daemonize yes`. The drop-in replaced `ExecStart` without those flags.
  - It now passes them. packages.redis.io's unit needs none, since its config has `daemonize no` and `supervised auto`.
  - Dry run in a 24.04 container with Ubuntu's `redis-server` 5:7.0.15: `setup_redis` left it active, with `NOAUTH`, `appendonly yes`, `maxmemory-policy noeviction`, `daemonize no` and `supervised systemd`, and it came back after a restart.
  - The README's native section says the installer keeps an existing Ubuntu Redis as it is, with Zillsh's settings added.
- **Verification, once each:**
  - **API checks:** `docker compose -f compose.dev.yml run --rm -T dev sh -c 'cd apps/api && pnpm lint && pnpm exec tsc --noEmit -p tsconfig.json && pnpm exec vitest run src/engine/ansible/ansible-runner.spec.ts -t inventory'`. oxlint found 0 warnings and 0 errors, tsc passed, and the unit test passed (1 passed, 7 skipped).
  - **ansible-lint:** `cd infra/ansible && ansible-lint --profile production` gave "Passed: 0 failure(s), 0 warning(s) in 54 files". The first try failed on YAML: `--showformat=${Version}` in a flow sequence needed quotes.
  - **shellcheck** on `install.sh` and the installer test passed.
  - **Deploy specs**, on a fresh t-073 stack (`down -v`, then `up -d --wait postgres redis testserver`): `docker compose -f compose.dev.yml run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run src/engine/ansible/ansible-runner.spec.ts src/engine/processors/server-bootstrap.spec.ts'`, 256 s. 2 files, 13 of 13 tests passed, including the test server's real bootstrap with its result read back.
  - **Installer case 20:** `caffeinate -i infra/docker/installer-test.sh 20`, 321 s, 31 of 31: the native install, the key `from="127.0.0.1,::1"`, the bootstrap Ready in 150 s, Odoo's `16 main` on 5432 and Zillsh's `18 zillsh` on 5433 both online, `postgresVersion` 16, Nginx running, Zillsh's units still up, the key replaced on a rerun and removed by `--no-this-server`.

  Nothing else failed, so nothing else was rerun. As asked, no other deploy spec ran, and there was no second full installer run.
