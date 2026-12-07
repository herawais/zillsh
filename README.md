# Zill

An open-source, self-hosted alternative to odoo.sh.

> **Status:** early planning. Nothing runs yet. See the [roadmap](docs/roadmap.md).

Connect a git repository of Odoo addons, push a branch, and Zill builds and runs it on your own servers. Every branch gets its own Odoo instance with a URL and an SSL certificate. Development, staging and production stages work the way they do on odoo.sh, and an existing odoo.sh repository deploys unchanged.

## Why

Hosted alternatives to odoo.sh exist, but none is open source. Zill is for Odoo developers, agencies and companies that want odoo.sh's workflow on servers they control.

## How it works

- **Control plane:** a NestJS API and a Next.js dashboard, installed with Docker Compose.
- **Your servers:** plain Ubuntu LTS machines. Zill configures them over SSH with Ansible and installs no agent.
- **Odoo:** runs natively, with no containers. Each instance has its own Linux user, systemd service, Python environment, Postgres database and Nginx site.

Details: [architecture overview](docs/architecture/overview.md).

## Planned for v1

- Push to deploy, with one instance per branch
- Development, staging and production stages, with a neutralized copy of production for staging
- Scheduled backups to S3-compatible storage, with restore
- Live logs, a web shell and a mail catcher
- Server and instance monitoring with alerts
- Teams with roles

## Contributing

Development runs entirely in Docker Compose; nothing is installed on your machine.

- [AGENTS.md](AGENTS.md): how the repository is organised and the rules every contributor follows, human or AI
- [docs/tasks/](docs/tasks/README.md): the backlog
- [docs/decisions/](docs/decisions/README.md): what has been decided, and what is still open

## License

[MIT](LICENSE)
