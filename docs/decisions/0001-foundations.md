# 0001: Foundations

Date: 2026-12-07

## Context

Zillsh is an open-source, self-hosted alternative to odoo.sh. The existing alternatives (OEC.sh, Cloudpepper and others) are closed source. These decisions were made by the owner before any code was written. Rows marked *proposal* were put forward during planning and accepted without objection; the owner can still overturn them.

## Decisions

### Product

| Topic | Decision | Consequence |
|---|---|---|
| Name | Zillsh (Zill until the owner renamed it on 2026-12-09) | The name is in the docs and every text people read. Identifiers kept `zill`, since installs and servers depend on them: the `@zill/*` package scope, `ZILL_*` variables, `X-Zill-Signature`, `zill-prod`, and the units and paths on managed servers |
| Goal | A self-host tool: one install manages your own servers and your clients' Odoo projects | Users, teams and roles. No sign-up flow, plans or billing |
| Tenancy | Every resource belongs to a team | Keeps a hosted version possible later without a data model rewrite |
| License | MIT | Anyone may fork and close their changes |
| V1 scope | Git push to build; development, staging and production stages; scheduled backups to S3-compatible storage; live logs, web shell and mail catcher; monitoring and alerts | See [roadmap.md](../roadmap.md) |

### Managed servers

| Topic | Decision | Consequence |
|---|---|---|
| Runtime | No Docker for Odoo. Ansible configures servers; each Odoo instance is a native process | Isolation comes from Linux users and systemd, not containers |
| Isolation | One Linux user, one systemd unit and one venv per instance | A web shell is a real host shell, so it must always run as the instance's own user |
| Odoo source | One shared checkout per Odoo version per server | Pulling an update changes the code under every instance of that version on that server, production included. Updating is an explicit per-server action and never a side effect of a build |
| Postgres | One native cluster per server; one database and one role per instance | Instances cannot read each other's data. All instances on a server share a Postgres version |
| Proxy | Nginx, one generated vhost per instance | Zillsh generates config files and manages certificates itself |
| Python | `uv` provides Python versions and venvs | No compiling Python on servers, no extra apt repositories |
| Server OS | Ubuntu LTS only | Roles stay small. Other distros are out of scope |
| Odoo versions | The versions Odoo currently supports, plus 16 and 17 | The exact list is in [open.md](open.md) |
| Project repo layout | odoo.sh compatible: addon folders anywhere, git submodules, `requirements.txt` at the root | An existing odoo.sh repository deploys unchanged |
| Git access | An SSH deploy key and a webhook per project | Works with any git provider. No OAuth app to register |

### Control plane

| Topic | Decision | Consequence |
|---|---|---|
| Backend | NestJS, TypeORM, Postgres | |
| Jobs | BullMQ with Redis | Redis is a required service of every install |
| Ansible execution | A BullMQ job spawns `ansible-playbook` as a child process; its output is the live log | The API image must contain Ansible and an SSH client |
| Frontend | Next.js with shadcn/ui | |
| API style (*proposal*) | REST. NestJS generates `docs/api/openapi.json`, and the dashboard generates its client from that file | The committed file is the contract between the API and the dashboard |
| Processes (*proposal*) | One NestJS process serves the API and runs the workers | Split into a separate worker process when load requires it |
| Install | Docker Compose, for the control plane only; a native install path was added by [decision 0005](0005-install-without-docker.md) | Odoo instances stay native on managed servers |

### Repository and process

| Topic | Decision | Consequence |
|---|---|---|
| Layout | One pnpm workspace with `apps/api` and `apps/web`. The engine is a set of modules inside the API. No shared packages | |
| Tooling (*proposal*) | pnpm workspaces only, no Turborepo or Nx | Add one when build times call for it |
| Local development | Docker Compose only. Nothing of Zillsh is installed or run natively on a developer's machine | Generators, installs, dev servers, tests, lint and Ansible all run in containers |
| Test server | A disposable Ubuntu LTS container with systemd and SSH in the dev compose file | A test target only. It is not how real instances run |
| Agents | Several AI agents, one area each, each in its own git worktree. `AGENTS.md` is the single source of instructions; every `CLAUDE.md` is a pointer to it | See the root [AGENTS.md](../../AGENTS.md) |
| Backlog | One markdown file per task in `docs/tasks/` | |
| Merging | The owner reviews and merges task branches into `main` locally | No remote yet, so there is no CI yet |
| Planning (*proposal*) | The owner plans each milestone and writes its task files | Agents do not invent tasks |

## Alternatives that were rejected

- **Docker over SSH** for Odoo instances: the owner chose Ansible and native processes instead.
- **Kubernetes** and **a per-server agent daemon**: too heavy for self-hosters.
- **A pinned Odoo checkout per instance** and **Odoo from a pip or deb package**: the owner chose a shared checkout per version.
- **A separate Postgres cluster or database server for production**: the owner chose one cluster per server.
- **Traefik and Caddy**: the owner chose Nginx.
- **Shared `packages/`** for contracts and the engine: more wiring with no need yet.
- **A flat `backend/` and `frontend/`**: two lockfiles and no single command for the repo.
