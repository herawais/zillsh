---
id: T-006
title: Production compose file
area: platform
status: done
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

**Done.** All seven acceptance criteria were run and pass. I tested on ports 3100 and 3101, because a dev stack was using 3000 and 3001 on the same machine; the defaults are 3000 and 3001.

**Choices made here:**

- **The project is named `zill-prod`,** so a production stack never shares containers or volumes with a dev checkout (a checkout in a folder called `zill` is the dev project `zill`).
- **Multi-stage images built with `pnpm deploy --prod`,** so the runtime holds only production dependencies and the build output. A BuildKit cache keeps pnpm's store between builds.
- **Migrations run in the API container's command** (`typeorm migration:run`, then `exec node`), so the app code is unchanged and the app still ends up as PID 1.
- **`init: true` on the API,** so the SSH processes Ansible leaves behind are reaped instead of piling up as zombies.
- **Redis runs with `--appendonly yes --maxmemory-policy noeviction`,** as BullMQ recommends, so queued jobs survive restarts and are never evicted.
- **Apps bind to 127.0.0.1 only.** The operator's reverse proxy provides TLS (open decision 14).
- **The only secret today is `POSTGRES_PASSWORD`.** Redis has no password because nothing outside the compose network can reach it.

**For the owner:**

- **Open decision 14 says "plain HTTP on one port", but the install publishes two:** the dashboard and the API. Getting to one port needs either a reverse proxy or Next.js rewrites from the dashboard to the API (web area) once the dashboard calls the API in M1. The decision text should follow whichever you choose.
- **The dashboard image is 710 MB** (API: 446 MB). Next.js's `output: 'standalone'` would cut it to about a quarter, but that is a change to `apps/web/next.config.ts` (web area).
- **Images are built from source on the install host.** Publishing prebuilt images (for example to GHCR) would need CI and a remote (open decision 13).
