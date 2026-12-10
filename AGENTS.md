# Zillsh: agent guide

Zillsh is an open-source, self-hosted alternative to odoo.sh. A control plane (NestJS API, Next.js dashboard) manages Ubuntu servers over SSH with Ansible. Each Odoo instance runs natively on those servers as its own Linux user, systemd unit and venv. No Docker is used for Odoo.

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

Areas meet only through these files and exports. Each has one writer. If you read a contract and need a change, the change is a task for the writer's area: say so in your Notes instead of editing it.

| Contract | Writer | Reader |
|---|---|---|
| [docs/api/openapi.json](docs/api/README.md) | api | web |
| [docs/architecture/playbook-contract.md](docs/architecture/playbook-contract.md) | ansible | engine |
| `apps/api/src/engine/jobs.ts`: job names and payload types | engine | api |
| What `EngineModule` exports: `AnsibleRunner` and, from T-010, the SSH tools | engine | api |
| The api's entities, and from T-009 the secret encryption provider | api | engine |
| Live log and web shell stream format, a doc under `docs/api/` from M2 | engine | web |

## Docker Compose only

Nothing of Zillsh is installed or run on the host machine. Every command that installs, generates, builds, runs, tests or lints goes through `docker compose`.

- Never run `pnpm`, `npm`, `npx`, `node`, `nest`, `next` or `ansible-*` on the host.
- Plain `git` runs on the host. Inside a worktree, git does not work in containers, because the worktree points at the main checkout by a host path.

## Commands

`dc` is short for `docker compose -f compose.dev.yml`, run from the root of your checkout.

```sh
dc up -d --wait postgres redis testserver   # start the services (add s3 for backup work)
dc run --rm dev <command>                   # run any tool: pnpm, node, ansible, ansible-lint
dc run --rm dev pnpm install                # install dependencies
dc up -d api web                            # run the apps, with reload
dc logs -f api                              # follow an app's output
dc exec testserver bash                     # a root shell on the test server
dc run --rm e2e npx playwright test         # browser tests, with web and api running
dc down                                     # stop everything; the test server is reset on the next up
dc down -v                                  # also delete the database, queue, SSH keys and test server
```

The `dev` service starts Postgres and Redis on its own. Start `testserver` yourself when a task needs it.

**Inside containers:**

| What | Where |
|---|---|
| Repository | `/workspace` |
| Postgres | `DATABASE_URL` (`postgres:5432`, user, password and database `zill`) |
| Redis | `REDIS_URL` (`redis:6379`) |
| Ansible project | `ZILL_ANSIBLE_DIR` (`/workspace/infra/ansible`) |
| Test server | host `testserver`, port 22, user `ubuntu` with passwordless sudo |
| Test server login key | `ZILL_TESTSERVER_KEY` |
| Test server host key | `ZILL_TESTSERVER_HOST_KEY`, and a ready `known_hosts` at `/keys/known_hosts` |
| Secret key (dev only) | `ZILL_SECRET_KEY` in `dev` and `api` |
| API, as the dashboard reaches it | `ZILL_API_URL` (`http://api:3000`) in `web` |
| Zillsh's public address | `ZILL_PUBLIC_URL` (`http://localhost:<ZILL_WEB_PORT>`) in `dev` and `api`; webhook URLs are built from it |
| S3 store for backups (dev only) | service `s3` at `http://s3:7070`, bucket `zill-backups`, region `us-east-1`, keys `zill-dev` / `zill-dev-secret-key`: `ZILL_DEV_S3_*` in `dev`, `api` and `e2e` |
| pnpm's package store | `.pnpm-store/` in your checkout (git-ignored), so `dc down -v` never touches another checkout |

**Browser tests** run in the `e2e` service: the official Playwright image **v1.65.2**, so `@playwright/test` in `apps/web` must be exactly `1.65.2`. Change both together. It runs as uid 1000 in `apps/web`, reaches the dashboard at `ZILL_E2E_BASE_URL` (`http://web:3000`), and has `ssh` and the dev key, so tests can add keys to the test server. Keys added to `/home/ubuntu/.ssh/authorized_keys` on the test server work as on a real server.

**Instances on the test server** answer through its Nginx under their host name. The development base domain is `zill.test`, which resolves nowhere, so send the name as a header, for example from the `e2e` service (it has `curl`):

```sh
dc run --rm e2e curl -s -H 'Host: main-sample-addons.zill.test' http://testserver/web/login
```

Reach the test server from the `dev` service:

```sh
dc run --rm dev ansible all -i testserver, -u ubuntu --private-key /keys/id_ed25519 \
  --ssh-common-args='-o UserKnownHostsFile=/keys/known_hosts -o StrictHostKeyChecking=yes' -m ping
```

**The test server's release** is Ubuntu 24.04 by default. To make it 26.04, set `ZILL_TESTSERVER_UBUNTU=resolute-20261123` in `.env` (see `.env.example`) and rebuild; remove the line and rebuild to go back. Each release is a dated tag of the `ubuntu` image. The installer test, `infra/docker/installer-test.sh`, follows the same choice.

```sh
dc up -d --build --wait testserver          # after changing ZILL_TESTSERVER_UBUNTU; resets the test server
```

**On the host:** the dashboard is at `http://localhost:3000` and the API at `http://localhost:3001` (in production only the dashboard is published; it forwards `/api`). Set `ZILL_WEB_PORT` and `ZILL_API_PORT` in `.env` (see `.env.example`) to change them, for example to run two checkouts at once. Postgres, Redis and the test server publish no ports.

## Working rules

- **One task, one branch, one worktree.** Branch names: `<area>/T-NNN-<slug>`. Worktrees live in `../zill-worktrees/`.
- **The owner merges.** You stop when the task is done. You never merge into `main`, and nothing counts as done for other agents until it is on `main`.
- **Commits** are small, with a message saying what changed and why. Start the subject with the task id: `T-002: add health endpoint`.
- **Verify before claiming.** Run every acceptance criterion and read the output. Report failures as failures.
- **Finish first, then test once (the owner's rule).** Build everything the task asks for before running its slow checks. While you work, run only fast ones: lint, `tsc`, and the unit tests of what you just changed. Run browser projects, deploy specs and full suites once, when the work is complete. If something fails, fix it and rerun only what failed. Never run a suite after each small change.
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
- `install.sh` installs the control plane on Ubuntu 24.04 or 26.04, in one of two modes, chosen once ([decision 0005](docs/decisions/0005-install-without-docker.md)):
  - `--mode docker`, the default, runs `compose.prod.yml`.
  - `--mode native` runs the systemd units `zillsh-api` and `zillsh-web` as the user `zillsh`, with the settings in `/etc/zillsh/zillsh.env`. Its tools are pinned in `install.sh` to Docker mode's versions.
  - Its flags are in `--help` and the README's Install section. Native mode adds `--database-url`, a PostgreSQL of the operator's own instead of the installer's cluster on 127.0.0.1:5433, and refuses `--proxy caddy`.
  - `infra/docker/installer-test.sh` tests both modes.
- The `testserver` service is an Ubuntu container with systemd and SSH. It stands in for a managed server during development and is never part of production.
- Pin tool versions (Node, pnpm, Ansible, base images). Update them in a task of their own, not on the side.

## Map

| Path | What |
|---|---|
| [README.md](README.md) | What Zillsh is, for humans |
| [docs/roadmap.md](docs/roadmap.md) | Milestones M0 to M6 |
| [docs/architecture/overview.md](docs/architecture/overview.md) | Components, flows, security rules |
| [docs/architecture/domain-model.md](docs/architecture/domain-model.md) | Terms and entities |
| [docs/architecture/server-layout.md](docs/architecture/server-layout.md) | What a managed server looks like |
| [docs/architecture/playbook-contract.md](docs/architecture/playbook-contract.md) | How the engine calls playbooks |
| [docs/decisions/](docs/decisions/README.md) | Decided and open decisions |
| [docs/tasks/](docs/tasks/README.md) | The backlog and the task protocol |
