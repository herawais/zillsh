# Zill: agent guide

Zill is an open-source, self-hosted alternative to odoo.sh. A control plane (NestJS API, Next.js dashboard) manages Ubuntu servers over SSH with Ansible. Each Odoo instance runs natively on those servers as its own Linux user, systemd unit and venv. No Docker is used for Odoo.

This file is the single source of instructions for every AI agent and every tool. Each `CLAUDE.md` only points here. Each area has its own `AGENTS.md` with more detail; read yours before you start.

## Start here

1. Find out which **area** you are working in. The owner tells you, or your task's `area` field does.
2. Read your area's brief from the table below.
3. Pick a task: follow the protocol in [docs/tasks/README.md](docs/tasks/README.md).
4. Read the files listed under Context in your task.

## Areas

Each area is owned by one agent at a time. Stay inside your area.

| Area | Owns | Brief |
|---|---|---|
| api | `apps/api/`, except `src/engine/` | [apps/api/AGENTS.md](apps/api/AGENTS.md) |
| engine | `apps/api/src/engine/` | [apps/api/src/engine/AGENTS.md](apps/api/src/engine/AGENTS.md), after [apps/api/AGENTS.md](apps/api/AGENTS.md) |
| web | `apps/web/` | [apps/web/AGENTS.md](apps/web/AGENTS.md) |
| ansible | `infra/ansible/` | [infra/ansible/AGENTS.md](infra/ansible/AGENTS.md) |
| platform | root files, `compose.*.yml`, `infra/docker/`, CI | the Platform section below |

### Documentation

| Path | Owner |
|---|---|
| `docs/api/README.md`, `docs/api/openapi.json` | api |
| The stream format doc in `docs/api/`, from M2 | engine |
| `docs/architecture/domain-model.md` | api |
| `docs/architecture/playbook-contract.md`, `docs/architecture/server-layout.md` | ansible |
| Everything else in `docs/`, including new task files | the owner |

In `docs/tasks/`, an agent edits only its own task file, and in it only `status` and Notes.

### Shared files

`pnpm-lock.yaml`, `apps/api/package.json` and `apps/api/src/app.module.ts` are edited by more than one area. Keep those edits minimal and rebase on `main` before you hand off. Both api and engine may add dependencies to `apps/api/package.json`.

## Contracts

Areas meet only through these files. Each has one writer. If you read a contract and need a change, the change is a task for the writer's area: say so in your Notes instead of editing it.

| Contract | Writer | Reader |
|---|---|---|
| [docs/api/openapi.json](docs/api/README.md) | api | web |
| [docs/architecture/playbook-contract.md](docs/architecture/playbook-contract.md) | ansible | engine |
| `apps/api/src/engine/jobs.ts`: job names and payload types | engine | api |
| Live log and web shell stream format, a doc under `docs/api/` from M2 | engine | web |

## Docker Compose only

Nothing of Zill is installed or run on the host machine. Every command that installs, generates, builds, runs, tests or lints goes through `docker compose`.

- Never run `pnpm`, `npm`, `npx`, `node`, `nest`, `next` or `ansible-*` on the host.
- Plain `git` runs on the host.
- Until T-001 is merged, no compose file exists and no task except T-001 can start.

## Commands

T-001 fills in this section with the real commands. Until then, the convention is:

```sh
docker compose -f compose.dev.yml up -d --wait postgres redis testserver
docker compose -f compose.dev.yml run --rm dev <command>
```

## Working rules

- **One task, one branch, one worktree.** Branch names: `<area>/T-NNN-<slug>`. Worktrees live in `../zill-worktrees/`.
- **The owner merges.** You stop when the task is done. You never merge into `main`, and nothing counts as done for other agents until it is on `main`.
- **Commits** are small, with a message saying what changed and why. Start the subject with the task id: `T-002: add health endpoint`.
- **Verify before claiming.** Run every acceptance criterion and read the output. Report failures as failures.
- **Decisions are the owner's.** Settled ones are in [docs/decisions/0001-foundations.md](docs/decisions/0001-foundations.md); do not reopen them. For anything in [docs/decisions/open.md](docs/decisions/open.md), use its default and note it. For anything not covered, stop and ask.
- **Keep it small.** Build what the task asks. No speculative abstractions, no scaffolding for later.
- **Words matter.** Use the terms from [docs/architecture/domain-model.md](docs/architecture/domain-model.md) in code, API paths and UI.

## Security rules

These hold in every area and are never simplified away.

- Secrets (server SSH keys, deploy keys, storage credentials, webhook secrets) are encrypted at rest, with a key from the environment.
- Secrets never appear in logs, error messages, job payloads or command-line arguments.
- SSH host keys are recorded when a server is added and verified on every connection.
- Webhooks are verified before they create anything.
- The web shell runs as the instance's own Linux user, never as root or the management user.
- Every query is scoped to the current user's team.
- No secret, key or `.env` file is ever committed.

## Platform

The platform area owns everything at the root that no app owns: `package.json`, `pnpm-workspace.yaml`, `.gitignore`, `.editorconfig`, `.env.example`, `compose.dev.yml`, `compose.prod.yml`, `infra/docker/`, and CI once a remote exists (open decision 13).

- `compose.dev.yml` serves development. Postgres and Redis publish no host ports. App ports come from environment variables, so two checkouts can run at once.
- `compose.prod.yml` installs the control plane. Containers run as non-root users. The API image contains Ansible, an SSH client and the playbooks.
- The `testserver` service is an Ubuntu container with systemd and SSH. It stands in for a managed server during development and is never part of production.
- Pin tool versions (Node, pnpm, Ansible, base images). Update them in a task of their own, not on the side.

## Map

| Path | What |
|---|---|
| [README.md](README.md) | What Zill is, for humans |
| [docs/roadmap.md](docs/roadmap.md) | Milestones M0 to M6 |
| [docs/architecture/overview.md](docs/architecture/overview.md) | Components, flows, security rules |
| [docs/architecture/domain-model.md](docs/architecture/domain-model.md) | Terms and entities |
| [docs/architecture/server-layout.md](docs/architecture/server-layout.md) | What a managed server looks like |
| [docs/architecture/playbook-contract.md](docs/architecture/playbook-contract.md) | How the engine calls playbooks |
| [docs/decisions/](docs/decisions/README.md) | Decided and open decisions |
| [docs/tasks/](docs/tasks/README.md) | The backlog and the task protocol |
