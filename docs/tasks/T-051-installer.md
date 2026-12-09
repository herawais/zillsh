---
id: T-051
title: One-line installer
area: platform
status: todo
depends_on: [T-049, T-050]
---

# T-051: One-line installer

## Goal

`curl -fsSL <url>/install.sh | sudo bash` takes a fresh Ubuntu server to a running zillsh. It clones the code, asks a few questions, and prints the dashboard's address and a one-time link for the first account ([decision 0002](../decisions/0002-installer-and-setup-token.md), as amended on 2026-12-09).

## Context

- [Decision 0002](../decisions/0002-installer-and-setup-token.md), including its amendment: the questions, Nginx or Caddy, and the native install coming later.
- `compose.prod.yml`, `.env.example`, `infra/docker/`, and the README's Install section.
- T-049's Notes: the `setup-token` command, and why cookies now follow `ZILL_PUBLIC_URL`.
- The `testserver` service in `compose.dev.yml`: an Ubuntu 24.04 container with systemd, which the installer test can build on.
- The Platform section of the root [AGENTS.md](../../AGENTS.md).

## Deliverables

1. **`install.sh` at the repository root**, in bash with `set -euo pipefail`, run as root, on Ubuntu 24.04 only (open decision 1). On anything else it stops before changing anything.
2. **The questions.** Under `curl | bash` the script itself arrives on stdin, so questions are read from `/dev/tty`. Each one has a flag, so an install can run unattended. `--yes` takes the defaults for anything not given by a flag. Without a terminal, the defaults are used. In order:
   1. **How to install** (`--mode docker|native`): Docker, the default and recommended, or without Docker.
      - "Without Docker" says it's coming in a later release, and that this server stays unchanged. Then it exits 0.
      - In Docker mode, zillsh's own Postgres and Redis always run in Docker, and nothing is asked about them.
   2. **Domain** (`--domain <name>`): "A domain that points to this server, for HTTPS. Leave empty to use http://<address>:3000."
   3. **With a domain, the proxy** (`--proxy nginx|caddy`):
      - **Nginx** (the default) runs on this server with Let's Encrypt through certbot. It's the same web server managed servers use, which matters if this host later runs Odoo too (roadmap).
      - **Caddy** runs in Docker with automatic HTTPS.
   4. **With a domain, an email for Let's Encrypt** (`--email`, optional): for certificate expiry notices.
   5. **A summary,** answered with "Continue? [Y/n]". It's skipped with `--yes`.

   Two more flags exist for forks and for the test: `--repo <git URL>` (default `https://github.com/herawais/zillsh.git`) and `--ref <branch or tag>` (default `main`).
3. **Docker:** if Docker or the Compose plugin is missing, they come from Docker's official apt repository. An existing Docker is kept if its Compose plugin is v2.
4. **The code:**
   - It is cloned into `/opt/zillsh` at `--ref` only when it isn't there yet. Otherwise it is fetched and checked out.
   - Not `/opt/zill`: that path belongs to managed servers (`server-layout.md`), and this host may become one later.
5. **`.env`** at `/opt/zillsh/.env`, owner root, mode 0600, with the answers saved so a later run asks nothing it already knows.
   - On the first run it gets `POSTGRES_PASSWORD` (from `openssl rand -hex 32`), `ZILL_SECRET_KEY` (from `openssl rand -base64 32`) and `ZILL_PUBLIC_URL`.
   - It never prints or logs a secret. It prints the file's path and says to back up `ZILL_SECRET_KEY`.
6. **The address:**
   - **Without a domain:** `http://<address>:3000`, where `<address>` is the source address of the default route.
     - If that address is private, a warning says the server may be unreachable from outside.
     - The dashboard is published on all interfaces, and the installer warns that the setup link travels over plain HTTP.
   - **With a domain:** `https://<domain>`, and the dashboard stays on 127.0.0.1.
     - It warns when the domain doesn't resolve to this server's address.
     - If no certificate can be obtained, the install still finishes. It prints the `http://` address and says how to get the certificate once DNS is right.
7. **Nginx:**
   - It installs `nginx`, `certbot` and `python3-certbot-nginx`. An existing Nginx is kept, and the installer only adds its own site.
   - The site is `/etc/nginx/sites-available/zillsh`, enabled, and forwards to `127.0.0.1:3000` with the `X-Forwarded-*` headers.
   - Buffering is off and the read timeout long, so the live updates stream (server-sent events) isn't held back.
   - Then `certbot --nginx -d <domain> --non-interactive --agree-tos --redirect`, with `-m <email>` or `--register-unsafely-without-email`.
   - It stops with a message if something other than Nginx holds port 80 or 443.
8. **Caddy:** a `caddy` service in `compose.prod.yml` under the `caddy` profile, using a pinned image on ports 80 and 443 with volumes for its data. `infra/docker/Caddyfile` holds `{$ZILL_DOMAIN} { reverse_proxy web:3000 }`. The installer sets `COMPOSE_PROFILES=caddy` and `ZILL_DOMAIN` in `.env`.
9. **`compose.prod.yml`:** the dashboard's bind address becomes `${ZILL_WEB_BIND:-127.0.0.1}`. The installer sets `0.0.0.0` only without a domain.
10. **Start:**
    - It runs `docker compose -f compose.prod.yml up -d --build --wait`, then waits until the public address answers.
    - While no account exists, it runs T-049's `setup-token` and prints the link in a box: "Open this link to create the first account. It works once, for 24 hours."
    - Once an account exists, it prints only the address.
    - A later run before the first account prints a fresh link and voids the old one.
11. **Later runs** upgrade in place: they fetch `--ref`, rebuild and restart. `.env`, the answers and the volumes are kept.
12. **`.env.example`** documents `ZILL_WEB_BIND`, `ZILL_DOMAIN` and `COMPOSE_PROFILES`.
13. **The installer test.** A dev compose service under its own profile, privileged and built on the test server image, runs Docker inside itself and runs `install.sh --repo /src --ref <branch>` against the mounted checkout. `infra/docker/installer-test.sh` drives the criteria below.
14. **shellcheck,** pinned, in the dev image.
15. **Docs:** the README already describes the installer as "coming in M8"; make it current (drop "coming", check every flag and message matches). Keep the manual steps below it. `docs/decisions/open.md` decision 14 lists Nginx and Caddy.

## Acceptance criteria

The installer test runs each case in a fresh container:

1. **Default, unattended** (`--yes`):
   - It exits 0 and prints `http://<address>:3000/setup?token=…`.
   - `.env` is root's, mode 0600, and holds the generated values. None of them appears in the output.
   - The link's page answers 200. `POST /api/setup` with its token creates the account (201), and a second one gets 409.
2. **The questions, answered through a pseudo-terminal** (for example with `script`), with Docker, no domain and yes. The result is the same as in case 1. A second run asks nothing and finishes with the same `.env`.
3. **"Without Docker":** it exits 0 with the "later release" message. Nothing is installed: no Docker, no `/opt/zillsh`.
4. **A second run after the account exists:**
   - It exits 0 and prints the address but no link.
   - `.env` is byte-for-byte unchanged.
   - The account still signs in.
5. **Two runs before any account:** the second link's token works, and the first one gets 403.
6. **`--domain zill.test --proxy nginx --yes`:**
   - Nginx runs with the `zillsh` site.
   - `curl -H 'Host: zill.test' http://127.0.0.1/` reaches the dashboard.
   - The dashboard's port listens only on 127.0.0.1.
   - certbot's failure (there's no public DNS) is reported, and the install finishes with the `http://` address.
7. **`--domain zill.test --proxy caddy --yes`:**
   - The `caddy` container runs on 80 and 443, and the dashboard listens only on 127.0.0.1.
   - `ZILL_PUBLIC_URL` is `https://zill.test`.
   - Real certificates can't be tested here (roadmap: Let's Encrypt is untested end to end).
8. **Other hosts:** on a non-Ubuntu-24.04 image, it stops before changing anything.
9. **shellcheck** passes on `install.sh` and the test script. `docker compose -f compose.prod.yml config` is valid with and without the `caddy` profile.
10. **Timings:** the Notes give how long a fresh install took, and how much of that was the image builds.

## Out of scope

- **The native install** (roadmap, after M8). This includes choosing between your own and a native Postgres, which belongs to it.
- Published images and a registry: the installer builds on the server, as `compose.prod.yml` does today.
- Adding this host as a managed server (roadmap, after M8).
- Uninstalling.

## Notes
