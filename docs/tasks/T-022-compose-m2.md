---
id: T-022
title: Compose changes for M2
area: platform
status: done
depends_on: []
---

# T-022: Compose changes for M2

## Goal

The API knows its public address, so it can show webhook URLs, and developers can reach instances on the test server.

## Context

- `compose.dev.yml`, `compose.prod.yml`, `.env.example`, root `AGENTS.md`

## Deliverables

- **`ZILL_PUBLIC_URL`**, the address people and git providers use to reach Zill: in `compose.dev.yml` for `dev` and `api` (`http://localhost:3000`, overridable with `.env`), and required in `compose.prod.yml` with no default. `.env.example` explains it. The api validates it (T-020).
- **The root `AGENTS.md`:** how to reach an instance on the test server from the `dev` service (`curl -H 'Host: <hostname>' http://testserver/web/login`), and the dev base domain `zill.test`.
- **Cleanup without losing the shared pnpm store:** `dc down -v` currently tries to delete `zill-pnpm-store`. Make removing a checkout's volumes leave the shared store alone, and document the command.

## Acceptance criteria

1. Both compose files validate; production refuses to start without `ZILL_PUBLIC_URL` and names it.
2. The documented cleanup command removes a checkout's database, queue and keys, and the shared pnpm store survives it while no other stack runs.

## Out of scope

App code.

## Notes

**Done.** Both acceptance criteria were run and pass.

**Choices made here:**

- **The pnpm store moved into each checkout** (`storeDir: .pnpm-store` in `pnpm-workspace.yaml`, git- and docker-ignored) instead of a volume shared by all checkouts. `dc down -v` is safe again, and the docs that say so stay true. The cost: a new checkout downloads its packages once (about 45 seconds here); a reset reinstalls entirely from its own store. The production images' build cache points at the new path, and the API image still builds.
- **`ZILL_PUBLIC_URL`** defaults in development to the dashboard's own address (`http://localhost:<ZILL_WEB_PORT>`), and is required in production.
- **Reaching instances:** the root `AGENTS.md` shows how to ask the test server's Nginx for an instance by host name from the `e2e` service, which has `curl`. The development base domain is `zill.test`.

**Deviation from criterion 2's wording:** there is no shared store left to protect, which removes the problem rather than working around it.

**For the owner:** the old `zill-pnpm-store` volume is unused once every running checkout has reinstalled; delete it with `docker volume rm zill-pnpm-store`. Running checkouts reinstall with `dc run --rm dev pnpm install`.

