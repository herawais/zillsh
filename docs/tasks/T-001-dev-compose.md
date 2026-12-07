---
id: T-001
title: Dev compose file
area: platform
status: todo
depends_on: []
---

# T-001: Dev compose file

## Goal

One compose file in which every other task runs. Nothing of Zill is ever installed or run on a developer's machine, so until this exists no other agent can start.

## Context

- [AGENTS.md](../../AGENTS.md): the Docker Compose rule and the platform section
- [0001-foundations.md](../decisions/0001-foundations.md): local development and test server
- [open.md](../decisions/open.md): decision 1 (Ubuntu release)

## Deliverables

- `compose.dev.yml` at the repo root with these services:
  - `postgres` and `redis`: health checks, named volumes, **no host ports**.
  - `dev`: the tool service, used as `dc run --rm dev <command>`. One image with Node, pnpm, Ansible, ansible-lint and an SSH client. The repo is mounted into it.
  - `testserver`: Ubuntu LTS running systemd and an SSH server, standing in for a managed server. Reachable from other services as `testserver`. Accepts the dev SSH key for a user with passwordless sudo.
  - `api` and `web`: defined now so that T-002 and T-003 never edit this file. Same image as `dev`. They run `pnpm --filter @zill/api start:dev` and `pnpm --filter @zill/web dev`. Host ports come from `ZILL_API_PORT` (default 3001) and `ZILL_WEB_PORT` (default 3000). They will not start until the apps exist; that is expected.
  - Both `dev` and `api` receive `DATABASE_URL`, `REDIS_URL` and `ZILL_ANSIBLE_DIR` (the mounted `infra/ansible`), because tests run in `dev`.
  - The dev SSH private key and the test server's host key are readable inside `dev` and `api` at paths given by `ZILL_TESTSERVER_KEY` and `ZILL_TESTSERVER_HOST_KEY`, so tests can connect to `testserver` the way the engine connects to a real server.
- Dockerfiles under `infra/docker/`.
- A dev SSH key pair for the test server, generated on first use and ignored by git.
- Root `package.json`: pin `packageManager` (pnpm) and `engines.node` to the current active LTS.
- `.env.example` listing every variable the compose file reads.
- The **Commands** section of the root `AGENTS.md`, filled in with the real commands.

## Acceptance criteria

1. `dc config --quiet` exits 0.
2. `dc up -d --wait postgres redis testserver` exits 0 with all three healthy.
3. `dc run --rm dev pnpm --version` prints the version pinned in `package.json`.
4. `dc run --rm dev ansible-playbook --version` and `dc run --rm dev ansible-lint --version` exit 0.
5. From the `dev` service, an Ansible ping of `testserver` returns `pong`, and `systemctl is-system-running` on it reports `running` or `degraded`.
6. `dc down -v` followed by criterion 2 gives a factory-fresh test server.
7. The stack starts from two checkouts at the same time without name or port conflicts, given different `ZILL_API_PORT` and `ZILL_WEB_PORT`.
8. `git status` shows no key material and no `.env` file as tracked or untracked-but-not-ignored.

## Out of scope

App code, the production compose file (T-006), CI.

## Notes
