---
id: T-007
title: Accounts and sessions
area: api
status: done
depends_on: []
---

# T-007: Accounts and sessions

## Goal

A fresh install lets one person create the first account. After that, people log in and out, and every endpoint except a few public ones requires a session. Everything else in M1 sits behind this.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md)
- [overview.md](../architecture/overview.md): Security rules
- [domain-model.md](../architecture/domain-model.md)
- [open.md](../decisions/open.md): decisions 4 (login and sessions) and 15 (first account)

## Deliverables

- **Entities and a migration:** `User` (email, unique without regard to case; name; password hash; created at) and `Session` (user, SHA-256 of the token, created at, expires at).
- **Passwords** hashed with `scrypt` from `node:crypto`, with a random salt and the parameters stored with the hash. At least 12 characters.
- **Endpoints:**

  | Method and path | Access | Does |
  |---|---|---|
  | `GET /setup` | public | `{ needed: true }` while no user exists |
  | `POST /setup` `{ name, email, password }` | public | Creates the first user and logs them in. 409 once any user exists |
  | `POST /auth/login` `{ email, password }` | public | Sets the session cookie. Unknown email and wrong password give the same 401 |
  | `POST /auth/logout` | session | Deletes the session and clears the cookie |
  | `GET /auth/me` | session | `{ id, name, email }` |

- **Session cookie** `zill_session`: a random 32-byte token, `HttpOnly`, `SameSite=Lax`, `Path=/`, 30 days, and `Secure` when `NODE_ENV=production`. Only the token's SHA-256 is stored.
- **A global guard:** every route needs a valid session unless marked public. `/health` stays public.
- **Request checks:** a global `ValidationPipe` with `class-validator` that rejects unknown fields. Requests with a body must be `application/json` (415 otherwise); together with `SameSite=Lax` this blocks cross-site form posts.
- **Login throttling:** after 10 failed attempts for one email within 15 minutes, further attempts get 429 until the window passes.
- **Migrations at startup:** the app applies pending migrations when it starts (TypeORM's `migrationsRun`), so a fresh dev stack works without a manual step.
- **Test isolation**, which every later api and engine task relies on:
  - API tests use their own database, `zill_test`, created and migrated by a Vitest global setup from `DATABASE_URL`, and Redis database 1. They never touch the dev stack's data.
  - Test files run one at a time. A helper empties every table, and each end-to-end file that needs a clean state calls it first.
  - The global setup sets `ZILL_ENGINE_WORKERS=false`, so app instances started by tests process no jobs. T-011 introduces the variable; its own tests turn workers on.
- **OpenAPI:** a cookie security scheme on protected routes. Regenerate `docs/api/openapi.json`.
- **Docs:** add `Session` to `domain-model.md`. Add to the Commands section of `apps/api/AGENTS.md` that the API's tests need the test server running (left open by T-005).

## Acceptance criteria

End-to-end tests in `apps/api/test/` prove each of these, and `dc run --rm dev pnpm --filter @zill/api test` exits 0:

1. On an empty database, `GET /setup` says needed; `POST /setup` returns 201 with a session cookie; then `GET /setup` says not needed and a second `POST /setup` returns 409.
2. Logging in with the right password sets a cookie. A wrong password and an unknown email return identical 401 responses.
3. `GET /auth/me` is 401 without a cookie and 200 with one; after logout, the old cookie gets 401.
4. A session past its expiry gets 401.
5. The database holds neither the plain password nor the plain session token.
6. The 11th failed login for one email within 15 minutes gets 429.
7. An unknown field gets 400, a 9-character password gets 400, and a form-encoded body gets 415.
8. `/health` answers without a cookie. Lint passes, and regenerating the OpenAPI file leaves it unchanged.
9. Running the API's tests leaves the `zill` database's users unchanged.
10. After `dc down -v` and `dc up -d api`, `curl localhost:3001/auth/me` from the host answers 401 with no manual migration.

## Out of scope

Teams, password reset, email, OAuth, two-factor login.

## Notes

**Done.** All ten acceptance criteria were run and pass; the API's suite has 30 tests. A wiped dev stack answered 401 on `/auth/me` with no manual step, and a test run left the dev database's one user untouched while writing to `zill_test`.

**Choices made here:**

- **Entities and migrations are listed in `src/config/database.ts`,** not found by file name. TypeORM would load such files with Node directly, which bypasses the TypeScript build in Vitest and fails on decorators. This replaces T-002's convention; the API brief says so.
- **UUIDs come from Postgres's built-in `gen_random_uuid()`** (`uuidExtension: 'pgcrypto'`, `installExtensions: false`), so no extension needs installing.
- **The app runs migrations when it starts** (`migrationsRun`). The production image's explicit migration step is now redundant but harmless.
- **Global guards** instead of middleware: `JsonOnlyGuard` answers 415 to non-JSON bodies, then `AuthGuard` requires a session except on `@Public()` routes. Being module providers, they apply in tests too.
- **Passwords:** scrypt with N=2^15, r=8, p=1 and the parameters stored with each hash. An unknown email is checked against a dummy hash, so both failures take as long.
- **Setup takes a Postgres advisory lock,** so two simultaneous requests cannot both create a first account.
- **The login throttle is in memory** (one API process), marked with a `ponytail:` comment naming the move to Redis.
- **No cookie library:** the guard reads the one cookie it needs from the header.

**For the next agents:**

- **T-008:** `AuthService.createUser()` and `createSession()` are ready for accepting invites; extend `MeDto` and `toMe()` with teams.
- **All api and engine tests:** use `createTestApp()`, `resetDatabase()` and `sessionCookie()` from `test/app.ts`. Test files run one at a time.
- **Engine (T-011):** the test environment already sets `ZILL_ENGINE_WORKERS=false`.

