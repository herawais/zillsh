# API (`apps/api`)

The NestJS control plane: REST endpoints, auth, Zillsh's data model, webhooks. The engine also lives in this app, under `src/engine/`.

This file has two parts. **Conventions** apply to everyone working anywhere in `apps/api/`, engine included. **The api area** applies only to the api agent.

Read the root [AGENTS.md](../../AGENTS.md) first.

## Conventions (whole app)

- **Stack:** NestJS, TypeScript in strict mode, TypeORM on Postgres, BullMQ on Redis, `@nestjs/swagger` for OpenAPI.
- **Package name:** `@zill/api`.
- **One module per feature**, under `src/modules/<feature>/`. Nest's standard file names: `<feature>.module.ts`, `<feature>.controller.ts`, `<feature>.service.ts`, `<feature>.entity.ts`, `dto/`.
- **Configuration** comes from environment variables, validated at startup. A missing or invalid value stops the app with a message naming the variable. `process.env` is read in exactly two places: `src/config/` (api) and `src/engine/engine.config.ts` (engine). Each area declares its own variables there.
- **Database:** schema changes only through migrations in `src/migrations/`. `synchronize` stays off. The app applies pending migrations when it starts. Ids are UUIDs from Postgres's built-in `gen_random_uuid()`.
- **Validation:** every request body and query is a DTO checked with `class-validator`. Unknown fields are rejected.
- **Errors:** throw Nest's HTTP exceptions. No stack traces or secrets in responses.
- **Logging:** Nest's logger. Never log secrets, tokens, keys or full request bodies.
- **Tests:** unit tests next to the code as `*.spec.ts`; end-to-end tests of the API in `test/`. The engine keeps all its tests, including ones that run real playbooks, inside `src/engine/`.
  - Tests use their own Postgres database, `zill_test`, and Redis database 1 (`test/test-env.ts`), never the dev stack's data. Test files run one at a time.
  - End-to-end tests boot the API with `createTestApp()` from `test/app.ts`. Call `resetDatabase()` first when the test needs a fresh install, and use `sessionCookie()` to log in.
  - `ZILL_ENGINE_WORKERS=false` in tests: app instances started by tests process no jobs.
  - Every route needs a session unless marked `@Public()`. Request bodies must be JSON.
  - A change (any method but `GET`, `HEAD` and `OPTIONS`) that a browser says comes from another site gets 403, `@Public()` routes included: `Sec-Fetch-Site` must be `same-origin`, `none` or absent. Only the dashboard's own pages change anything; a client that is no browser sends no such header. An `Origin`, when there is one, must name the host the request was sent to (`ownOrigin` in `auth/own-origin.ts`): `X-Forwarded-Host` from the dashboard, else `Host`, or `ZILL_PUBLIC_URL`'s.
- **Commands:** see below. Everything runs in compose.

- **Modules:** ES modules. Relative imports end in `.js`, even from `.ts` files: `import { x } from './x.js'`.
- **Style:** Prettier formats, oxlint lints with type information. Warnings fail the lint.

## Layout

Folders appear when they first hold a file.

```
apps/api/
├─ src/
│  ├─ main.ts            validates config, then starts the app
│  ├─ app.module.ts
│  ├─ data-source.ts     TypeORM CLI only, for migrations
│  ├─ openapi.ts         writes docs/api/openapi.json
│  ├─ config/            config.ts (environment), database.ts (TypeORM options)
│  ├─ modules/           one folder per feature: health, then auth, teams, servers,
│  │                     instances (with repositories, updates and webhooks),
│  │                     submodule-keys, integrations, backups, monitoring,
│  │                     activity, overview
│  ├─ migrations/
│  └─ engine/            the engine area, see its own AGENTS.md
└─ test/                 end-to-end tests of the API (*.e2e-spec.ts)
```

**Register every entity and migration in `src/config/database.ts`.** They are listed there, not found by file name, because TypeORM would load such files with Node directly and bypass the TypeScript build in tests.

## Commands

`dc` is `docker compose -f compose.dev.yml`. Run `dc run --rm dev pnpm install` once after cloning and whenever a lockfile changes.

```sh
dc up -d api                                       # run on http://localhost:3001 with reload
dc logs -f api
dc run --rm dev pnpm --filter @zill/api lint
dc run --rm dev pnpm --filter @zill/api exec prettier --write "src/**/*.ts" "test/**/*.ts"
dc up -d --wait testserver s3                      # the engine's and backups' tests need them
dc run --rm dev pnpm --filter @zill/api test       # all tests, in the zill_test database
dc run --rm dev pnpm --filter @zill/api build
dc run --rm dev pnpm --filter @zill/api openapi    # regenerate docs/api/openapi.json and commit it
dc run --rm dev pnpm --filter @zill/api migration:generate src/migrations/<Name>
dc run --rm dev pnpm --filter @zill/api migration:run
```

`migration:generate` compares the entities with the dev database, so run `migration:run` first. Then add the new migration to the list in `src/config/database.ts`.

## The api area

**Owns:** everything in `apps/api/` except `src/engine/`. Also `docs/api/README.md`, `docs/api/openapi.json` and `docs/architecture/domain-model.md`.

**Does not touch:** `src/engine/`, `apps/web/`, `infra/`.

**Writes contracts:**

- `docs/api/openapi.json`. Regenerate and commit it in the same branch as any change to an endpoint, DTO or response. Never edit it by hand. The dashboard is built against it.
- `docs/architecture/domain-model.md`. Keep it true to the entities.

**Reads contracts:** `src/engine/jobs.ts`. To start background work, import a job name and payload type from it and add the job to the queue. Never invent a job name. If a job you need is missing, propose a task for the engine area.

**Owns entities and migrations,** including the ones the engine reads and updates, such as Update outcomes and Server facts. If the engine needs a new column, that is a change you make.

**Rules:**

- Every endpoint is authorized and scoped to the current user's team. A request for another team's resource gets 404, not 403.
- Secrets are stored encrypted. The API never returns a secret after it is stored; only its public part or a placeholder.
- Webhook endpoints verify the signature before anything else.
- Route paths use the domain model's plural nouns: `/servers`, `/instances/:id/repositories`.
