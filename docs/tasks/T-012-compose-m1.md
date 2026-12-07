---
id: T-012
title: Compose changes for M1
area: platform
status: done
depends_on: []
---

# T-012: Compose changes for M1

## Goal

The dev and production stacks provide what M1 needs: a secret key for stored server keys, the address the dashboard forwards API calls to, a test server that accepts newly added keys, and a browser for end-to-end tests. The production install moves to a single published port.

## Context

- [AGENTS.md](../../AGENTS.md): Platform section and Commands
- `compose.dev.yml`, `compose.prod.yml`, `infra/docker/`
- [open.md](../decisions/open.md): decisions 14 (one port) and 18 (secrets at rest)

## Deliverables

- **`compose.dev.yml`:**
  - `ZILL_SECRET_KEY` for `dev` and `api`: a fixed value, commented as development-only.
  - `ZILL_API_URL: http://api:3000` for `web`.
  - An `e2e` service from the official Playwright image, pinned to one version. It mounts the repository at `/workspace` with `apps/web` as its working directory, so `npx playwright test` uses the workspace's own `@playwright/test`. It also has an SSH client and the `keys` volume, so tests can add a key to the test server, and it reaches `web` at `http://web:3000`.
  - **The Playwright version** must be one pnpm's minimum release age accepts, or this task adds the exemption to `pnpm-workspace.yaml` (a platform file). Record the version in the root `AGENTS.md`: T-013 installs the same `@playwright/test` version.
- **The test server** also reads `~/.ssh/authorized_keys`, so a key added there for `ubuntu` works, as on a real server. `/home/ubuntu/.ssh` exists with mode 0700, owned by `ubuntu`. The dev key in `/keys` keeps working.
- **`compose.prod.yml`:**
  - `ZILL_SECRET_KEY` required, with no default; compose refuses to start without it and names it.
  - `ZILL_API_URL: http://api:3000` for `web`.
  - The API no longer publishes a host port. The dashboard forwards `/api` to it (open decision 14, implemented in T-013).
- **`.env.example`:** `ZILL_SECRET_KEY` with how to generate it (`openssl rand -base64 32`).
- **README, Install:** set `ZILL_SECRET_KEY`, and back it up: without it, stored server keys cannot be read. Only the dashboard port remains.

## Acceptance criteria

1. `docker compose -f compose.dev.yml config --quiet` and the same for `compose.prod.yml` (with a filled `.env`) exit 0.
2. `compose.prod.yml` without `ZILL_SECRET_KEY` refuses to start and names it.
3. After a new public key is appended to `/home/ubuntu/.ssh/authorized_keys` on the test server, SSH with that key succeeds from the `e2e` service; the dev key still works.
4. The `e2e` service runs the pinned image tag, and while `web` runs, `dc run --rm e2e node -e "fetch('http://web:3000').then(r => process.exit(r.ok ? 0 : 1))"` exits 0.
5. In a running production stack, `docker port zill-prod-api-1` shows nothing and the dashboard port is still published.

## Out of scope

App code. The dashboard's forwarding is T-013.

## Notes

**Done.** All five acceptance criteria were run and pass.

**Choices made here:**

- **Playwright 1.65.2,** the newest release. It is six days old, which pnpm's minimum release age accepts, so no exemption was needed. It is recorded in the root `AGENTS.md`.
- **The `e2e` service uses the official image unchanged.** It already has `ssh`, `curl` and Node 26.14, and its `ubuntu` user is uid 1000, like `node` in the dev image, so it can read the dev key and write to the repository. `shm_size: 1gb` keeps Chromium from running out of shared memory.
- **The dev `ZILL_SECRET_KEY`** decodes to the text `dev-only-secret-key-not-for-prod`, so nobody mistakes it for a real secret.
- **The test server** reads `/keys/authorized_keys` and then `~/.ssh/authorized_keys`; `/home/ubuntu/.ssh` exists with mode 0700.

**For the next agents:**

- **T-013:** install `@playwright/test` at exactly `1.65.2`, and read the base URL from `ZILL_E2E_BASE_URL`.
- **Running checkouts** pick up the new environment variables only when their containers are recreated (`dc up -d`).

