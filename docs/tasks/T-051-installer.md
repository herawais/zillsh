---
id: T-051
title: One-line installer
area: platform
status: todo
depends_on: [T-049, T-050]
---

# T-051: One-line installer

## Goal

`curl -fsSL <url>/install.sh | sudo bash` takes a fresh Ubuntu server to a running zillsh. It prints the dashboard's address and a one-time link for the first account ([decision 0002](../decisions/0002-installer-and-setup-token.md)).

## Context

- [Decision 0002](../decisions/0002-installer-and-setup-token.md), all of it.
- `compose.prod.yml`, `.env.example`, `infra/docker/`, and the README's Install section.
- T-049's Notes: the `setup-token` command, and why cookies now follow `ZILL_PUBLIC_URL`.
- The `testserver` service in `compose.dev.yml`: an Ubuntu 24.04 container with systemd, which the installer test can build on.
- The Platform section of the root [AGENTS.md](../../AGENTS.md).

## Deliverables

1. **`install.sh` at the repository root**, in bash with `set -euo pipefail`, run as root.
   - **Flags:**
     - `--domain <name>`
     - `--repo <git URL>` (default `https://github.com/herawais/zillsh.git`, also used for forks and the test)
     - `--ref <branch or tag>` (default `main`)
   - **Hosts:** Ubuntu 24.04, as for managed servers (open decision 1). On anything else it stops with a clear message.
   - **Docker:** if Docker or the Compose plugin is missing, they come from Docker's official apt repository. An existing Docker is kept if its Compose plugin is v2.
   - **The code:** cloned into `/opt/zillsh` at `--ref`, or fetched and checked out on a later run.
     - Not `/opt/zill`: that path belongs to managed servers (`server-layout.md`), and this host may become one later (see the roadmap).
   - **`.env`** at `/opt/zillsh/.env`, owner root, mode 0600, written only on the first run:
     - `POSTGRES_PASSWORD` from `openssl rand -hex 32`
     - `ZILL_SECRET_KEY` from `openssl rand -base64 32`
     - `ZILL_PUBLIC_URL`, and the variables below
     - It never prints or logs a secret. It prints the file's path and says to back up `ZILL_SECRET_KEY`.
   - **The address:**
     - **Without `--domain`:** `http://<address>:3000`. `<address>` is the source address of the default route. If that address is private, a warning says the server may be unreachable from outside and suggests `--domain`.
     - The dashboard is then published on all interfaces, and the installer warns that the setup link travels over plain HTTP.
     - **With `--domain`:** `https://<domain>`, with Caddy in front, and the dashboard stays on 127.0.0.1. A warning appears when the domain doesn't resolve to this server's address, because Let's Encrypt would then fail.
   - **Start:** `docker compose -f compose.prod.yml up -d --build --wait`. After it, the installer waits until the public address answers. With `--domain` it waits at most 2 minutes for the certificate, then prints what to check.
   - **The link:**
     - While no account exists, it runs T-049's `setup-token` and prints the URL in a box: "Open this link to create the first account. It works once, for 24 hours."
     - Once an account exists, it prints only the address.
     - A later run before the first account prints a fresh link and voids the old one.
   - **Later runs** upgrade in place: they fetch `--ref`, rebuild and restart. `.env` and the volumes are kept.
2. **`compose.prod.yml`:**
   - The dashboard's bind address becomes `${ZILL_WEB_BIND:-127.0.0.1}`. The installer sets `0.0.0.0` only without `--domain`.
   - **A `caddy` service under the `caddy` profile:** a pinned `caddy` image on ports 80 and 443, with volumes for its data and config.
   - Its Caddyfile, `infra/docker/Caddyfile`, holds `{$ZILL_DOMAIN} { reverse_proxy web:3000 }`.
   - The installer turns it on with `COMPOSE_PROFILES=caddy` and `ZILL_DOMAIN` in `.env`.
3. **`.env.example`** documents `ZILL_WEB_BIND`, `ZILL_DOMAIN` and `COMPOSE_PROFILES`.
4. **The installer test.** A dev compose service under its own profile, privileged and built on the test server image, runs Docker inside itself and runs `install.sh --repo /src --ref <branch>` against the mounted checkout. A script, `infra/docker/installer-test.sh`, drives the criteria below.
5. **shellcheck,** pinned, in the dev image. `install.sh` and the test script pass it.
6. **Docs:**
   - The README's Install section leads with the one-liner. The manual steps stay below it.
   - `docs/decisions/open.md` decision 14: the installer's flags.

## Acceptance criteria

The installer test runs each case in a fresh container and checks every step:

1. **Default install:**
   - It exits 0 and prints `http://<address>:3000/setup?token=…`.
   - `.env` is root's, mode 0600, and holds the three generated values.
   - None of those values appears in the installer's output.
   - The printed link's page answers 200.
   - `POST /api/setup` with its token creates the account (201). A second one gets 409.
2. **A second run after the account exists:**
   - It exits 0 and prints the address but no link.
   - `.env` is byte-for-byte unchanged.
   - The account still signs in, so the volumes were kept.
3. **Two runs before any account:** the second link's token works, and the first one gets 403.
4. **`--domain zill.test`:**
   - The `caddy` container runs.
   - `ss` shows the dashboard's port only on 127.0.0.1, and Caddy on 80 and 443.
   - `ZILL_PUBLIC_URL` is `https://zill.test`.
   - The certificate itself can't be tested here, as for instances (roadmap: Let's Encrypt is untested end to end).
5. **Other hosts:** on a non-Ubuntu or non-24.04 image, the installer stops before changing anything.
6. **shellcheck** passes. `docker compose -f compose.prod.yml config` is valid with and without the `caddy` profile.
7. **Timings:** the Notes give how long a fresh install took, and how much of that was the image builds.

## Out of scope

- Published images and a registry. The installer builds on the server, as `compose.prod.yml` does today; images can come with CI (open decision 13).
- Adding this host as a managed server (roadmap, after M8).
- Uninstalling.

## Notes
