---
id: T-051
title: One-line installer
area: platform
status: done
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

### What was done

- **`install.sh`** at the repository root (bash, `set -euo pipefail`). All of it runs from `main`, on its last line, so a download cut short runs nothing.
  - **Checks first:** Ubuntu 24.04, then root. On anything else it stops with "Zillsh installs on Ubuntu 24.04 only, and this is …. Nothing was changed."
  - **Questions:** read from `/dev/tty`, in order:
    1. how to install
    2. the domain
    3. with a domain, the proxy
    4. with Nginx, the email
    5. the summary, "Continue? [Y/n]"
  - **Flags:** `--mode`, `--domain`, `--proxy`, `--email`, `--yes`, `--repo` and `--ref`. Without a terminal it uses the defaults and the flags given.
  - **"Without Docker":** says it comes in a later release, changes nothing, and exits 0.
  - **Docker:** installed from Docker's apt repository when missing. An existing Docker is kept when its Compose plugin is v2 or later; this machine has Compose v5.
  - **The code:** cloned into `/opt/zillsh` at `--ref`, or fetched and checked out on later runs. A later run fetches from the clone's `origin` unless `--repo` is given.
  - **`.env`:** `/opt/zillsh/.env`, root:root, 0600, written on the first run. It holds:
    - `POSTGRES_PASSWORD` (`openssl rand -hex 32`) and `ZILL_SECRET_KEY` (`openssl rand -base64 32`)
    - `ZILL_PUBLIC_URL`
    - the answers: `ZILL_DOMAIN`, `ZILL_PROXY`, `ZILL_LETSENCRYPT_EMAIL`
    - `ZILL_WEB_BIND`, `COMPOSE_PROFILES`
  - **Secrets:** never printed. Values go through the environment, never the command line. Later runs rewrite `.env` only when a value really changes.
  - **Address without a domain:** `http://<default route's source address>:3000`, on all interfaces. It warns when the address is private, and that the setup link travels over plain HTTP.
  - **With a domain:** the dashboard stays on 127.0.0.1. It warns when the domain doesn't resolve to the server's address. It stops before changing anything when a process other than the chosen proxy holds port 80 or 443.
  - **Nginx:**
    - installs `nginx`, `certbot` and `python3-certbot-nginx`, and keeps an existing Nginx
    - writes `/etc/nginx/sites-available/zillsh` once, since certbot then edits it, and enables it
    - forwards to `127.0.0.1:3000` with the `X-Forwarded-*` headers, `proxy_buffering off` and `proxy_read_timeout 1h`
    - runs `certbot --nginx -d <domain> --non-interactive --agree-tos --redirect`, with `-m <email>` or `--register-unsafely-without-email`
    - **Without a certificate,** `ZILL_PUBLIC_URL` stays `http://<domain>`, the install finishes, and it says to run the installer again once DNS is right. A later run then gets the certificate and switches `ZILL_PUBLIC_URL` to `https://`.
  - **Caddy:** `COMPOSE_PROFILES=caddy` and `ZILL_DOMAIN`. `ZILL_PUBLIC_URL` is `https://<domain>`. If Caddy has no certificate after about a minute, the installer warns and finishes.
  - **Start and the link:**
    - `docker compose -f compose.prod.yml up -d --build --wait`, then a wait until the address answers
    - then T-049's `setup-token`; its link is printed in a box, "Open this link to create the first account. It works once, for 24 hours."
    - once an account exists, only the address
    - it ends with `.env`'s path, the advice to back up `ZILL_SECRET_KEY`, and the log, `/var/log/zillsh-install.log`, where apt and certbot write
  - **Later runs:** they use the answers saved in `.env`. Flags that differ are ignored, with a warning.
- **`compose.prod.yml`:**
  - the dashboard binds to `${ZILL_WEB_BIND:-127.0.0.1}`
  - a `caddy` service under the `caddy` profile: `caddy:2.11.3-alpine`, ports 80, 443 and 443/udp, volumes `caddy-data` and `caddy-config`, waiting for a healthy `web`
  - `infra/docker/Caddyfile` holds `{$ZILL_DOMAIN} { reverse_proxy web:3000 }`
- **`.env.example`** documents `ZILL_WEB_BIND`, `ZILL_DOMAIN`, `COMPOSE_PROFILES`, `ZILL_PROXY` and `ZILL_LETSENCRYPT_EMAIL`.
- **The installer test:**
  - **`installer-test`** is a compose profile in `compose.dev.yml`, built on the test server's image (`additional_contexts: service:testserver`, `infra/docker/installer-test.Dockerfile`).
    - It is privileged, with systemd, and adds `iproute2`. SSH is masked.
    - The repository's git directory is mounted at `/src`. In a worktree, that is the main checkout's `.git`, since a worktree's own `.git` is a file.
    - The inner Docker's data and containerd's are on named volumes. Docker 29 keeps images in containerd, and on the container's own overlayfs, extracting a layer fails ("failed to convert whiteout file").
  - **`installer-test-jammy`** (`ubuntu:jammy-20261110`) is case 8's other host.
  - **`infra/docker/installer-test.sh`** runs on the host with git and `docker compose` only, and runs with macOS's bash 3.2.
    - It runs the cases, each in a fresh container, with install.sh from the branch's last commit on stdin, as under `curl | bash`.
    - Case 2 drives the questions through `script`.
    - Each case's log, timed, goes to `test-results/installer/` (git-ignored at the root now).
- **shellcheck 0.10.0** is pinned in the dev image (`SHELLCHECK_VERSION`).
- **Docs:**
  - The README's Install section describes the installer as it is now: the questions, a table of the flags, what a domain changes, and what a later run keeps. The manual steps stay below it.
  - Open decision 14 lists Nginx and Caddy.
  - Following the owner's naming rule, everything a person reads in the installer and the Install section says Zillsh. Identifiers are unchanged: `ZILL_*`, `zill-prod`, `/opt/zillsh`, the site name.

### Choices

- **The email is asked only with Nginx.** The task's Caddyfile has no email line, and an empty `{$VAR}` there wouldn't parse. The README's flags table says so.
- **Case 7 checks the live stream through Caddy under `zill.localhost`. This switch is test-only.** zill.test can get no certificate here, so after its own checks the test sets `ZILL_DOMAIN=zill.localhost` in the container's `.env` and recreates `caddy`. Caddy serves that name with its own local certificate. The installer itself never does this.
- **Later runs don't reconfigure the domain or proxy.** Flags that differ from the saved answers are ignored, with a warning, because switching proxies would need cleanup the task doesn't ask for.

### Case 4: what its failures were

- **First failure** ("the account still signs in", while every other check of the case passed): **a bug in the test, not in the installer.**
  - The driver's log showed `installer-test.sh: line 45: test: too many arguments`.
  - The driver runs with macOS's bash 3.2. There, a backslash-newline inside `"$(…)"` gave the check an extra word, so `test` failed before comparing anything.
  - Replaying the old line with a stub that prints `200` fails the same way, with 6 arguments to `check`.
  - The installer was fine. Replayed by hand:
    - sign-in gave 200 before and after a second run
    - the second run recreated no container (API and Postgres "Running"), and `.env` stayed byte-identical
    - the API ran over 3 minutes with 0 restarts and no error in its log
  - **Fixed:** the check calls a `login` helper, and `expect` refuses a wrong argument count, so this can't pass or fail silently again.
- **Second failure** (502s, then "container zill-prod-api-1 is unhealthy" on the second run): **leftovers from my own manual debugging.**
  - I had left Zillsh's containers and volumes in the shared Docker volume. With `restart: unless-stopped`, they restarted in the next case with an old Postgres volume that didn't match the new `.env` password.
  - **Fixed:** the driver now tidies them at the start of a run and on exit.
- **Clean case 4, two runs in a row, each from a fresh container** (`installer-test.sh 4 4`): all 6 checks passed both times, 43 s and 46 s. The second run recreated no container. It passed a third time in the full sequence below.

### Evidence

`infra/docker/installer-test.sh` with no arguments runs cases 9, 3, 8, 1, 2, 4, 5, 6 and 7 in one sequence, at commit `60db292`. Result: **48 checks, all passed**, each case in a fresh container.

| Case | Checks | Time |
|---|---|---|
| 9. shellcheck on both scripts; `compose.prod.yml config` with and without `caddy` | 3/3 | 0 s |
| 3. `--mode native`: "comes in a later release", exit 0; no Docker, no `/opt/zillsh`, no log | 3/3 | 8 s (cold) |
| 8. `ubuntu:jammy-20261110`: exit 1, "Ubuntu 24.04 only, and this is Ubuntu 22.04.5 LTS"; no `/opt/zillsh`, no Docker, no log, no apt source | 3/3 | 0 s (cold; image already pulled) |
| 1. `--yes`: exit 0; prints `http://172.21.0.2:3000/setup?token=…`; `.env` root:root 0600 with the generated values; neither secret in the output; the link answers 200; `POST /api/setup` 201, a second 409 | 7/7 | **194 s (cold)** |
| 2. Through `script`, answering Docker, no domain, yes: the questions appear; the same checks as case 1; a second run asks nothing and keeps `.env`'s SHA-256 | 11/11 | 45 s |
| 4. Account created; second run exits 0, prints the address and no link, `.env` byte-identical, the account still signs in (200) | 6/6 | 44 s |
| 5. Two links that differ: the first token 403, the second 201 | 3/3 | 45 s |
| 6. `--domain zill.test --proxy nginx --yes`: Nginx active with the `zillsh` site; `curl -H 'Host: zill.test' http://127.0.0.1/` reaches the dashboard (through `/login` to the setup page); port 3000 only on 127.0.0.1; "Let's Encrypt gave no certificate for zill.test" reported; ends with `http://zill.test`; `curl -N` through Nginx shows `event: ready` | 7/7 | 57 s |
| 7. `--domain zill.test --proxy caddy --yes`: `caddy` running, with 80 and 443 listening; port 3000 only on 127.0.0.1; `ZILL_PUBLIC_URL=https://zill.test`; `curl -N` through Caddy shows `event: ready` (under the test-only `zill.localhost`) | 5/5 | 90 s |

**Timings (criterion 10).** A fresh install, case 1 on an empty Docker data directory, took **188 s** in the installer (194 s in the case, with its checks):

| Step | From | To | Took |
|---|---|---|---|
| Prerequisites | 0 s | 16 s | 16 s |
| Docker from Docker's repository | 16 s | 27 s | 11 s |
| Clone and `.env` | 27 s | 27 s | under 1 s |
| Pulls and image builds | 27 s | 179 s | **152 s** |
| Start until the API is healthy | 179 s | 188 s | 9 s |

- The image builds are **about 80 %** of a fresh install. Postgres and Redis were pulled by 39 s, and the two images built by 179 s.
- Measured on this Mac's Docker Desktop (6 CPUs, 12.5 GB). A small VPS will build slower.

**What the warm cases shared:** Docker's and containerd's data volumes, so case 1's images and build cache. Each warm case still got a fresh container, with a new apt install of Docker, no `/opt/zillsh`, a new `.env` and new Zillsh data volumes. The driver removes Zillsh's containers and volumes after every case and before a run. Warm cases took 44 to 90 s; case 7's includes about 30 s of waiting for Caddy's certificate.

**Bugs the test found in the installer, fixed:** `ask` set its own local variable instead of the caller's, which broke the menu and the summary question (found by case 2).

### For later

- The installer test needs the branch committed: it installs from `--ref`.
- After an interrupted run, the next run tidies up. To start from scratch: `docker compose -f compose.dev.yml --profile installer-test down -v`.
- With Docker 29, each later run rebuilds the images, which is quick with the cache. In one manual run they came out with new IDs and every container was recreated. In the test's later runs nothing was recreated.
- `RUN_INSTALLER` (T-050) and `--repo`'s default agree on `https://github.com/herawais/zillsh`. Whether the repository is public is with the owner.
