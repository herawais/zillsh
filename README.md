# Zillsh

An open-source, self-hosted alternative to odoo.sh.

> **Status:** v1 is feature-complete (milestones M0 to M6). M7 made the dashboard live, and M8 added a one-line installer and a team overview. Everything is tested end to end against disposable Ubuntu servers, but nothing has run against real servers in production yet. See the [roadmap](docs/roadmap.md) for what's next and the known gaps.

Connect a git repository of Odoo addons, push a branch, and Zillsh builds and runs it on your own servers. Every branch gets its own Odoo instance with a URL and an SSL certificate. Development, staging and production stages work the way they do on odoo.sh, and an existing odoo.sh repository deploys unchanged.

## Why

Hosted alternatives to odoo.sh exist, but none is open source. Zillsh is for Odoo developers, agencies and companies that want odoo.sh's workflow on servers they control.

## How it works

- **Control plane:** a NestJS API and a Next.js dashboard, installed with Docker Compose.
- **Your servers:** plain Ubuntu 24.04 machines (26.04 is next). Zillsh configures them over SSH with Ansible and installs no agent.
- **Odoo:** runs natively, with no containers. Each instance has its own Linux user, systemd service, Python environment, Postgres database and Nginx site.

Details: [architecture overview](docs/architecture/overview.md).

## What it does

- Push to deploy, with one instance per branch
- Development, staging and production stages, with a neutralized copy of production for staging
- Scheduled backups to S3-compatible storage, with restore
- Live logs, a web shell and a mail catcher
- Server and instance monitoring with alerts
- Teams with roles
- A live dashboard: build cards, activity, notifications and toasts update as things happen. Every page keeps the same layout: search, actions, save and delete are always in the same place.

## Install

The control plane runs on any Linux host with Docker. The installer takes Ubuntu 24.04 or 26.04, and installs Zillsh there with Docker or without it. Odoo does not run there: it runs natively on the servers Zillsh manages, which run Ubuntu 24.04 for now.

### One-line installer

On a fresh Ubuntu 24.04 or 26.04 server ([decision 0002](docs/decisions/0002-installer-and-setup-token.md)):

```sh
curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh | sudo bash
```

It clones Zillsh into `/opt/zillsh`, then asks:

1. **How to install:** with Docker (the default), or without Docker, as systemd services built on the server ([decision 0005](docs/decisions/0005-install-without-docker.md)). The mode is chosen once. See [Without Docker](#without-docker) below.
   - **Without Docker, the database:** the installer's PostgreSQL (the default), or your own, by URL.
2. **A domain** that points to the server, for HTTPS. Leave it empty to use `http://<server address>:3000`.
   - **Without a domain, the address** people use to reach the server. The default is the server's own address. If that is private, as on AWS EC2 and most clouds, the default is the public address that `https://checkip.amazonaws.com` sees. That lookup is the installer's only request outside the install.
3. **With a domain, the proxy:** Nginx on the server with Let's Encrypt through certbot (the default), or Caddy in Docker with automatic HTTPS. Without Docker, it is always Nginx.
4. **With Nginx, an email** for Let's Encrypt (optional). Caddy doesn't ask for one.
5. **Whether a team may add this server in the dashboard** ("This server", yes by default), so its Odoo instances run on the same machine as Zillsh. See below.
6. **A summary,** to confirm.

With Docker, it installs Docker from Docker's apt repository if it is missing, and writes the generated secrets and your answers to `/opt/zillsh/.env`, readable by root only. Without Docker, they go to `/etc/zillsh/zillsh.env`. Then it starts Zillsh and prints a one-time link that creates the first account, valid for 24 hours.

Each question has a flag, for unattended installs. Without a terminal, as in cloud-init, the defaults are used.

| Flag | |
|---|---|
| `--mode docker\|native` | How to install, with Docker or without it. Chosen once: a later run in the other mode is refused |
| `--database-url <URL>` | Without Docker only: your own PostgreSQL, as `postgres://user:password@host:5432/database`. Without it, the installer's |
| `--domain <name>` | The domain; empty for `http://<server address>:3000` |
| `--address <IP or host name>` | Without a domain: the address people use, instead of the detected one. No lookup then |
| `--proxy nginx\|caddy` | With a domain, the proxy. Caddy only with Docker |
| `--email <address>` | With Nginx only: an email for Let's Encrypt (optional). Caddy registers without one |
| `--this-server`, `--no-this-server` | Whether a team may add this server in the dashboard (yes by default) |
| `--yes` | Take the defaults, or on a later run the saved settings, for anything not given, and don't ask |
| `--repo <git URL>`, `--ref <branch or tag>` | Where the code comes from: `https://github.com/herawais/zillsh.git` and `main` by default |

```sh
curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh \
  | sudo bash -s -- --yes --domain zill.example.com --proxy nginx --email you@example.com
```

- **Without a domain,** the dashboard listens on all interfaces at port 3000, and the setup link travels over plain HTTP: open it on a network you trust.
- **On a cloud server,** let the cloud's firewall allow TCP port 3000 (on AWS, the instance's security group), or 80 and 443 with a domain. A public address that isn't static (on AWS, use an Elastic IP) may change when the server stops and starts; run the installer again with `--address` then.
- **With a domain,** the dashboard stays on 127.0.0.1 behind the proxy. If Let's Encrypt cannot issue a certificate yet, because the domain does not point to the server, the install still finishes over `http://<domain>`. Run the installer again once DNS is right.
- **Running the installer again** upgrades Zillsh in place, in the mode the first run chose: it fetches `--ref`, rebuilds and restarts, and keeps the settings file (`.env`, or `/etc/zillsh/zillsh.env` without Docker), your answers and the data. Before the first account exists, it also prints a fresh setup link and voids the old one.
- **Changing settings later:** run the installer again with `--domain`, `--proxy`, `--email`, `--address`, `--this-server` or `--no-this-server`. Interactively, it shows the saved settings and asks "Change them? [y/N]". A change keeps the secrets in the settings file and the data, and moves Zillsh to the new proxy. Leaving Caddy removes its container. Leaving Nginx removes the `zillsh` site; Nginx stays installed, and stops if it serves nothing else. Going back from a domain to a bare address isn't supported.
- **Back up `ZILL_SECRET_KEY`** from `/opt/zillsh/.env`, or `/etc/zillsh/zillsh.env` without Docker. The installer's log is `/var/log/zillsh-install.log`.

#### Without Docker

Zillsh then runs as two systemd units on the server, under a system user `zillsh`, with no Docker ([decision 0005](docs/decisions/0005-install-without-docker.md)).

- **Requirements:** Ubuntu 24.04 or 26.04, on x86_64 or arm64, with about 2 GB of memory, since Zillsh is built on the server. Below that, the installer warns, and with a terminal asks before it goes on. Ports 3000 and 3001 must be free, and 5433 with the installer's PostgreSQL.
- **What it installs,** each at the version Docker mode runs:
  - Node 26.14.0 from nodejs.org and pnpm, in `/usr/local/lib/zillsh`
  - ansible-core 2.22.1 in a venv there, on CPython 3.13 that uv installs
  - Redis 8 from packages.redis.io
  - with the installer's database, PostgreSQL 18 from apt.postgresql.org

  The installer checks every download it makes outside apt against the SHA-256 its project publishes.
- **Zillsh's database,** by default, is the installer's: a PostgreSQL 18 cluster `zillsh` on 127.0.0.1:5433, with a generated password. For your own, give `--database-url`, or choose it at the question, which reads the URL without showing it. The role in the URL must own the database. The installer logs in with the URL before it changes anything, and stores it only in `/etc/zillsh/zillsh.env`.
- **Redis** keeps an append-only file and never evicts a queued job, as in Docker mode. Since every user on the server can reach 127.0.0.1, it also takes a password, generated by the installer. A Redis already installed from Ubuntu's own packages (7.x) stays as it is, with these settings added: the installer doesn't upgrade it to 8.
- **The layout:**
  - the code in `/opt/zillsh`, owned by `zillsh` and built there with pnpm's lockfile frozen
  - the settings and secrets in `/etc/zillsh/zillsh.env`, readable by root and the `zillsh` group only
  - the `zillsh` user's home in `/var/lib/zillsh`
- **The units:**
  - `zillsh-api` applies pending migrations, then serves the API on 127.0.0.1:3001.
  - `zillsh-web` serves the dashboard on port 3000, bound as in Docker mode, and forwards `/api` to the API.

  Both restart on failure and start at boot. See them with `systemctl status zillsh-api zillsh-web` and `journalctl -u zillsh-api`.
- **The mode is chosen once.** A later run that asks for the other mode is refused before it changes anything: the installer doesn't switch modes. To switch, back up Zillsh's data and install it afresh.
- **Back up** `ZILL_SECRET_KEY` and Zillsh's database: the cluster `zillsh` (`sudo -u postgres pg_dump -p 5433 zill`), or your own.

#### This server

On a single VPS, Zillsh can manage the machine it runs on. In the dashboard, **Add server** then offers **This server (where Zillsh runs)**: give it a name and its bootstrap starts. There's no address to type, no key to copy and no fingerprint to compare.

- **What the installer does:** it asks Zillsh's API for a new SSH key, which the API stores only encrypted, along with this server's own host key (`/etc/ssh/ssh_host_ed25519_key.pub`), which it trusts. The installer adds the public key to root's `authorized_keys` with `from="<subnet>"`, so it works only from Zillsh's Docker network. That subnet is pinned in `compose.prod.yml` as `172.30.86.0/24`; set `ZILL_SUBNET` in `.env` if it clashes with a network the server reaches, then run the installer again. Without Docker, the key has `from="127.0.0.1,::1"`, and Zillsh connects to 127.0.0.1. Each run replaces the key, and `--no-this-server` removes it.
- **One team at a time** manages this server. Others see it's taken. Deleting the server frees it.
- **Not with Caddy:** Caddy holds ports 80 and 443, which the Odoo sites' Nginx needs. Run the installer again with `--proxy nginx --this-server` to switch.
- **Root must be able to log in with a key.** If `sshd -T` shows `permitrootlogin no`, the installer leaves the option off and says why. Zillsh never changes a server's SSH settings.
- **The trade-off:** an Odoo instance that escapes its Linux user here could reach Zillsh and the SSH keys of your other servers. For production with several servers, run Zillsh on a machine of its own.
- Bootstrap then sets up the machine as any managed server: native Postgres on port 5432 and Nginx on 80 and 443, beside Zillsh's containers, which publish only the dashboard's port 3000. Without Docker, Zillsh's own PostgreSQL stays on 127.0.0.1:5433, and the bootstrap installs the PostgreSQL that Ubuntu's `postgresql` package names, as on any server. Zillsh stays in `/opt/zillsh`; the managed server's files go in `/opt/zill`.
- **Not on Ubuntu 26.04 yet:** managed servers run 24.04 for now, so on a 26.04 machine the bootstrap stops at its release check.

### Install by hand

```sh
git clone https://github.com/herawais/zillsh.git && cd zillsh
cp .env.example .env
# In .env, set POSTGRES_PASSWORD (openssl rand -hex 32), ZILL_SECRET_KEY (openssl rand -base64 32)
# and ZILL_PUBLIC_URL, the address people and git providers use to reach Zillsh
docker compose -f compose.prod.yml up -d --build --wait
docker compose -f compose.prod.yml exec api node dist/cli.js setup-token
```

The last command prints the link that creates the first account, `<ZILL_PUBLIC_URL>/setup?token=…`. The link works once, for 24 hours, and running the command again replaces it. Without a valid link, `/setup` refuses.

The dashboard listens on `http://127.0.0.1:3000` and also serves the API under `/api`. Change the port with `ZILL_WEB_PORT` in `.env`.

- **Back up `ZILL_SECRET_KEY`.** It encrypts the SSH keys Zillsh stores for your servers. Without it, Zillsh cannot reach them.
- **HTTPS:** the port serves plain HTTP on localhost only. Put your own reverse proxy with TLS in front of it, or use the installer's Nginx or Caddy. Sign-in cookies are marked secure when `ZILL_PUBLIC_URL` starts with `https://`. `ZILL_WEB_BIND` in `.env` changes the address the port listens on.
- **Upgrades:** pull the new code and run the same `up` command. Database migrations run when the API starts.
- **Data:** Zillsh's database and queue live in the Docker volumes `zill-prod_postgres` and `zill-prod_redis`. Back them up.
- **Stop:** `docker compose -f compose.prod.yml down`. Your data stays in the volumes.

## Contributing

Development runs entirely in Docker Compose; nothing is installed on your machine.

- [AGENTS.md](AGENTS.md): how the repository is organised and the rules every contributor follows, human or AI
- [docs/tasks/](docs/tasks/README.md): the backlog
- [docs/decisions/](docs/decisions/README.md): what has been decided, and what is still open

## License

[MIT](LICENSE)
