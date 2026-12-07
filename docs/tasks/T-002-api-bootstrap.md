---
id: T-002
title: API bootstrap
area: api
status: todo
depends_on: [T-001]
---

# T-002: API bootstrap

## Goal

The NestJS app exists in `apps/api`, runs in compose, talks to Postgres, and produces the OpenAPI file that the dashboard will build against.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md): target layout and conventions
- [overview.md](../architecture/overview.md)
- [docs/api/README.md](../api/README.md): rules for the OpenAPI file

## Deliverables

- A NestJS app named `@zill/api` in `apps/api`, TypeScript in strict mode.
  **Generate it into a temporary folder inside the `dev` service and move the result in.** The generator must not overwrite `apps/api/AGENTS.md`, `apps/api/CLAUDE.md` or `apps/api/src/engine/`.
- Configuration read from the environment and validated at startup. A missing or invalid value stops the app with a message naming the variable.
- TypeORM connected through `DATABASE_URL`. Schema changes go through migrations; `synchronize` is off. Scripts to generate and run migrations.
- `GET /health`: 200 when the database answers, 503 when it does not.
- OpenAPI generated with `@nestjs/swagger`, and a script `openapi` that writes `docs/api/openapi.json`. Commit the generated file.
- `lint` and `test` scripts, with one end-to-end test for `/health`.
- The **Commands** section of `apps/api/AGENTS.md`, filled in.

## Acceptance criteria

1. `dc up -d --wait postgres redis && dc up -d api`, then `curl -f localhost:3001/health` returns 200.
2. `dc stop postgres`, then `curl -i localhost:3001/health` returns 503. Start Postgres again afterwards.
3. `dc run --rm dev pnpm --filter @zill/api lint` exits 0.
4. `dc run --rm dev pnpm --filter @zill/api test` exits 0.
5. `dc run --rm dev pnpm --filter @zill/api openapi` leaves `git diff docs/api/openapi.json` empty, and the file describes `/health`.
6. The migration run script exits 0 against an empty database.
7. Starting `api` without `DATABASE_URL` fails at once with a message naming it.
8. `apps/api/AGENTS.md` is still Zill's brief.

## Out of scope

Auth, entities, any module except health, BullMQ, anything under `src/engine/`.

## Notes
