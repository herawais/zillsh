# Zill

An open-source, self-hosted alternative to odoo.sh.

> **Status:** v1 is feature-complete (milestones M0 to M6), and M7 made the dashboard live. Everything is tested end to end against a disposable Ubuntu server, but nothing has run against real servers in production yet. M8 is in progress: a one-line installer, and a team overview page. See the [roadmap](docs/roadmap.md) for what's next and the known gaps.

Connect a git repository of Odoo addons, push a branch, and Zill builds and runs it on your own servers. Every branch gets its own Odoo instance with a URL and an SSL certificate. Development, staging and production stages work the way they do on odoo.sh, and an existing odoo.sh repository deploys unchanged.

## Why

Hosted alternatives to odoo.sh exist, but none is open source. Zill is for Odoo developers, agencies and companies that want odoo.sh's workflow on servers they control.

## How it works

- **Control plane:** a NestJS API and a Next.js dashboard, installed with Docker Compose.
- **Your servers:** plain Ubuntu LTS machines. Zill configures them over SSH with Ansible and installs no agent.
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

The control plane runs on any Linux host with Docker. Odoo does not run there: it runs natively on the Ubuntu servers Zill manages.

### One-line installer (coming in M8)

The installer is being built in M8 ([decision 0002](docs/decisions/0002-installer-and-setup-token.md)). On a fresh Ubuntu 24.04 server it will run as:

```sh
curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh | sudo bash
```

It clones Zill into `/opt/zillsh`, then asks:

1. **How to install:** with Docker (the default), or without Docker (planned after M8).
2. **A domain** pointing to the server, for HTTPS. Leave it empty to use `http://<server address>:3000`.
3. **With a domain, the proxy:** Nginx on the server with Let's Encrypt (the default), or Caddy in Docker.
4. **With a domain, an email** for Let's Encrypt's expiry notices (optional).

It generates the secrets and starts Zill. Then it prints a one-time link that creates the first account, valid for 24 hours.

Each question also has a flag, for unattended installs:

```sh
curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh \
  | sudo bash -s -- --yes --domain zill.example.com --proxy nginx --email you@example.com
```

Running the installer again upgrades Zill in place and keeps your data.

### Install by hand

```sh
git clone https://github.com/herawais/zillsh.git zill && cd zill
cp .env.example .env
# In .env, set POSTGRES_PASSWORD (openssl rand -hex 32), ZILL_SECRET_KEY (openssl rand -base64 32)
# and ZILL_PUBLIC_URL, the address people and git providers use to reach Zill
docker compose -f compose.prod.yml up -d --build --wait
docker compose -f compose.prod.yml exec api node dist/cli.js setup-token
```

The last command prints the link that creates the first account, `<ZILL_PUBLIC_URL>/setup?token=…`. The link works once, for 24 hours, and running the command again replaces it. Without a valid link, `/setup` refuses.

The dashboard listens on `http://127.0.0.1:3000` and also serves the API under `/api`. Change the port with `ZILL_WEB_PORT` in `.env`.

- **Back up `ZILL_SECRET_KEY`.** It encrypts the SSH keys Zill stores for your servers. Without it, Zill cannot reach them.
- **HTTPS:** the port serves plain HTTP on localhost only. Put your own reverse proxy with TLS in front of it, or use the installer's Nginx or Caddy. Sign-in cookies are marked secure when `ZILL_PUBLIC_URL` starts with `https://`.
- **Upgrades:** pull the new code and run the same `up` command. Database migrations run when the API starts.
- **Data:** Zill's database and queue live in the Docker volumes `zill-prod_postgres` and `zill-prod_redis`. Back them up.
- **Stop:** `docker compose -f compose.prod.yml down`. Your data stays in the volumes.

## Contributing

Development runs entirely in Docker Compose; nothing is installed on your machine.

- [AGENTS.md](AGENTS.md): how the repository is organised and the rules every contributor follows, human or AI
- [docs/tasks/](docs/tasks/README.md): the backlog
- [docs/decisions/](docs/decisions/README.md): what has been decided, and what is still open

## License

[MIT](LICENSE)
