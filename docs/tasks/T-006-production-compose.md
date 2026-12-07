---
id: T-006
title: Production compose file
area: platform
status: todo
depends_on: [T-002, T-003, T-004]
---

# T-006: Production compose file

## Goal

Someone can install Zill's control plane on a server with Docker Compose and get a running API and dashboard.

## Context

- [AGENTS.md](../../AGENTS.md): the platform section
- [overview.md](../architecture/overview.md): Control plane
- [open.md](../decisions/open.md): decision 14

## Deliverables

- `compose.prod.yml` at the repo root: `api`, `web`, `postgres`, `redis`.
- Production Dockerfiles under `infra/docker/`:
  - the API image holds the built app, Ansible, an SSH client and the whole `infra/ansible/` folder, with `ZILL_ANSIBLE_DIR` pointing at it;
  - the dashboard image holds the production build of the Next.js app.
- Database migrations run on start, or through one documented command.
- `.env.example` extended with every variable the production file reads. Secrets have no default.
- An Install section in the root `README.md`.

## Acceptance criteria

1. `docker compose -f compose.prod.yml build` exits 0.
2. With an `.env` filled in from `.env.example`, `docker compose -f compose.prod.yml up -d --wait` exits 0 with every service healthy.
3. The API's `/health` returns 200 and the dashboard returns 200.
4. `docker compose -f compose.prod.yml exec api ansible-playbook --version` exits 0, and `server_bootstrap.yml` is present in the image.
5. Both app containers run as a non-root user.
6. Postgres and Redis publish no host ports, and their data survives `down` followed by `up`.
7. Starting with a secret missing from `.env` fails with a message naming it.

## Out of scope

CI (open decision 13), HTTPS for the dashboard itself (open decision 14), upgrades between Zill versions.

## Notes
