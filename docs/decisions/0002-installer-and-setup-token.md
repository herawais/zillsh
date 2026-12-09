# 0002: One-line installer and a setup token for the first account

Date: 2026-12-09

## Context

Installing the control plane today takes several manual steps: clone the repository, copy `.env.example`, generate `POSTGRES_PASSWORD` and `ZILL_SECRET_KEY`, start the production compose file, and put a TLS proxy in front.

Then the first account is created on `/setup`, which works for anyone while no account exists (open decision 15). On a server reachable from the internet, whoever opens `/setup` first owns the install.

The owner wants a fresh server to go from nothing to a running Zillsh with one command, and the first account to be safe from that race.

## Decision

1. **A one-line installer.** `install.sh` is run on a fresh Linux server as `curl -fsSL <url>/install.sh | sudo bash`, optionally with `--domain <name>`. It:
   - installs Docker and the Compose plugin if they are missing
   - fetches Zillsh
   - generates `POSTGRES_PASSWORD` and `ZILL_SECRET_KEY` into `.env`, readable by root only, and never prints them
   - sets `ZILL_PUBLIC_URL`
   - starts `compose.prod.yml` and waits until it is healthy
   - is safe to run again: a second run upgrades in place and keeps `.env` and the data volumes
2. **A setup token gates the first account.** On a fresh install the installer creates a one-time setup token and prints the URL to use it, for example `https://zill.example.com/setup?token=…`. `/setup` creates the first account only with that token:
   - The token is random, stored only as a hash, valid for 24 hours and usable once. Without it, `/setup` refuses.
   - Running the installer again before the first account exists prints a fresh token and voids the old one.
   - Once an account exists, `/setup` is closed for good, as today.
3. **The "super-admin" is the first account.** It creates the first team and becomes its owner, as in open decision 15. An instance-wide role above teams is not part of this. It can come later if needed.
4. **The public URL:**
   - **Default:** `http://<server's public address>:<port>`. The dashboard's port is published on all interfaces only when the installer runs without a domain, and it warns that the token travels over plain HTTP.
   - **With `--domain`:** the installer adds Caddy in front of the dashboard, with automatic HTTPS from Let's Encrypt on ports 80 and 443. It prints an `https://` URL. The dashboard port then stays on 127.0.0.1.
   - An operator with their own reverse proxy keeps doing what open decision 14 describes.

## Consequences

- Open decision 15 is settled and removed from `open.md`. Open decision 14 is narrowed: Caddy is the installer's option, and bringing your own proxy is the other.
- **New work, planned after M7** (see the roadmap):
  - **platform:** `install.sh`, a `compose.prod.yml` Caddy profile, `.env` generation, and a test that runs the installer in a fresh Ubuntu container.
  - **api:** the setup token. It is created by a CLI command that the installer runs inside the API container (`setup-token`), stored hashed, and checked by `/setup`.
  - **web:** `/setup` reads the token from the URL and explains a missing or expired one.
- The README's Install section becomes the one-liner, with the manual steps kept for those who want them.

## Amendment, 2026-12-09 (owner)

The owner refined the installer while planning M8 (T-051):

1. **The installer asks questions,** each also available as a flag for unattended installs. It clones the code into `/opt/zillsh` when it isn't there yet. The questions:
   - how to install
   - a domain
   - with a domain, the proxy and an optional Let's Encrypt email
   - a final confirmation
2. **How to install: Docker, or without Docker.**
   - Docker is the default, and the only path built in M8.
   - "Without Docker" is shown from the start but says it's coming later. This changes decision 0001's "Docker Compose for the control plane only": a native install path is planned after M8.
3. **The proxy with a domain: Nginx or Caddy.**
   - Nginx runs on the host with certbot, and is the default. It's the web server managed servers already use, so it also fits running Odoo on this host later.
   - Caddy runs in Docker.
   - This replaces point 4's "Caddy with `--domain`".
4. **Zillsh's own Postgres in Docker mode is always the bundled container.** Choosing your own or a native Postgres belongs to the native install.
5. **The public address** (T-055, from the first EC2 install). Without a domain, the address is the server's own, or, when that is private, the public one that `https://checkip.amazonaws.com` sees: the installer's one outside request. `--address`, or its question, sets it outright.
6. **A later run can change the settings** (T-055). `--domain`, `--proxy`, `--email` and `--address` apply on a later run, or interactively after "Change them? [y/N]". The secrets stay byte for byte, the old proxy is removed, and going back to a bare address isn't supported.
