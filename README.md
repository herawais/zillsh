# Zill

An open-source, self-hosted alternative to odoo.sh.

> **Status:** v1 is feature-complete (milestones M0 to M6) and tested end to end against a disposable Ubuntu server. It has not run against real servers in production yet. See the [roadmap](docs/roadmap.md) for known gaps.

Connect a git repository of Odoo addons, push a branch, and Zill builds and runs it on your own servers. Every branch gets its own Odoo instance with a URL and an SSL certificate. Development, staging and production stages work the way they do on odoo.sh, and an existing odoo.sh repository deploys unchanged.

## Why

Hosted alternatives to odoo.sh exist, but none is open source. Zill is for Odoo developers, agencies and companies that want odoo.sh's workflow on servers they control.

## How it works

- **Control plane:** a NestJS API and a Next.js dashboard, installed with Docker Compose.
- **Your servers:** plain Ubuntu LTS machines. Zill configures them over SSH with Ansible and installs no agent.
- **Odoo:** runs natively, with no containers. Each instance has its own Linux user, systemd service, Python environment, Postgres database and Nginx site.

Details: [architecture overview](docs/architecture/overview.md).

## What v1 does

- Push to deploy, with one instance per branch
- Development, staging and production stages, with a neutralized copy of production for staging
- Scheduled backups to S3-compatible storage, with restore
- Live logs, a web shell and a mail catcher
- Server and instance monitoring with alerts
- Teams with roles

## Install

The control plane runs on any Linux host with Docker. Odoo does not run there: it runs natively on the Ubuntu servers Zill manages.

**Coming in M8: a one-line installer** ([decision 0002](docs/decisions/0002-installer-and-setup-token.md)).
- `curl -fsSL <url>/install.sh | sudo bash -s -- --domain zill.example.com` will install Docker, generate the secrets, start Zill and put HTTPS in front.
- It will then print a URL with a one-time token for creating the first account.

Until then, install by hand:

```sh
git clone <this repository> zill && cd zill
cp .env.example .env
# In .env, set POSTGRES_PASSWORD (openssl rand -hex 32) and ZILL_SECRET_KEY (openssl rand -base64 32)
docker compose -f compose.prod.yml up -d --build --wait
```

The dashboard is then at `http://127.0.0.1:3000`; it also serves the API under `/api`. Change the port with `ZILL_WEB_PORT` in `.env`.

- **Back up `ZILL_SECRET_KEY`.** It encrypts the SSH keys Zill stores for your servers. Without it, Zill cannot reach them.
- **HTTPS:** the port serves plain HTTP on localhost only. Put your own reverse proxy with TLS in front of it (the installer will offer Caddy).
- **First account:** open `/setup` right away; until the installer's setup token lands, whoever reaches `/setup` first on a fresh install creates the first account.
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
