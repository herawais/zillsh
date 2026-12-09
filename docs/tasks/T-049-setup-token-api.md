---
id: T-049
title: Setup token for the first account
area: api
status: todo
depends_on: []
---

# T-049: Setup token for the first account

## Goal

On a fresh install, `/setup` creates the first account only with a one-time token that the installer prints. Whoever reaches a new install first can no longer claim it ([decision 0002](../decisions/0002-installer-and-setup-token.md)).

## Context

- [Decision 0002](../decisions/0002-installer-and-setup-token.md), point 2.
- `apps/api/src/modules/auth/`: `SetupController`, `AuthService.setup()` (the advisory lock `SETUP_LOCK`), `NewAccountDto`.
- `apps/api/src/config/config.ts`: `secureCookies`, and every place that reads it (`grep -rn secureCookies apps/api/src`).
- `apps/api/test/`: the helpers that create the first account (`app.ts`, `test-env.ts`).
- Your area's brief.

## Deliverables

1. **The token.**
   - A `setup_tokens` table (hash, expires at, created at) with its migration and entity.
   - The token is 32 random bytes, base64url. Only its SHA-256 is stored.
   - It is valid for 24 hours and usable once.
   - Creating a token deletes every other one, so only the newest works.
2. **`setup-token`, a command in the API image** (`src/cli.ts`, built to `dist/cli.js`). `node dist/cli.js setup-token`:
   - creates a token and prints one line on stdout, `<ZILL_PUBLIC_URL>/setup?token=<token>`, then exits 0
   - prints "Setup is already done" on stderr and exits 1 once an account exists
   - prints nothing else and never logs the token

   The installer (T-051) runs it with `docker compose exec -T api node dist/cli.js setup-token`.
3. **`POST /setup`** takes `token` (a required string) next to today's fields, in a DTO of its own.
   - The check runs inside the existing locked transaction: an existing account is 409, as today.
   - Otherwise a missing, wrong, expired or used token is **403**, with one message for all of these: "This setup link is invalid or has expired".
   - On success, the token is deleted in the same transaction that creates the account.
4. **`GET /setup?token=`** returns `{ needed, tokenValid }`, so the page can explain a bad link before anyone fills in the form. `token` is optional, and `tokenValid` is false without it.
5. **For development and tests only: `ZILL_SETUP_TOKEN`.**
   - When this variable is set, `/setup` also accepts that exact value, compared in constant time, with no expiry.
   - Config validation refuses to start when it is set and `NODE_ENV` is `production`.
   - **The owner allows one platform edit in this task:** in `compose.dev.yml`, set `ZILL_SETUP_TOKEN: zill-dev-setup-token` on `api` and `e2e`.
   - The API's own test helpers use the same mechanism.
6. **Secure cookies follow the public address.**
   - Sessions get the `Secure` flag when `ZILL_PUBLIC_URL` starts with `https://`, not whenever `NODE_ENV` is `production`. Otherwise the installer's default install, plain HTTP on the server's address, could never sign in.
   - Whatever else used `secureCookies` to mean "production" keeps that meaning under its own name. The webhook delivery checks are one such use.
7. `docs/api/openapi.json` regenerated; `docs/architecture/domain-model.md` gains the setup token.

## Acceptance criteria

1. `test/setup-token.e2e-spec.ts` passes and proves all of this:
   - no token, a wrong one, an expired one (`expires_at` moved into the past) and a used one each get 403 with the same message
   - the right one creates the account, and the next `POST /setup` is 409
   - a second token voids the first
   - the table holds the hash, never the token
   - `GET /setup` reports `tokenValid` correctly
2. The command is tested too:
   - `setup-token` prints a URL whose token works
   - it exits 1 once an account exists
   - its output contains nothing but that one line
3. Config validation refuses `ZILL_SETUP_TOKEN` together with `NODE_ENV=production`, in a unit test.
4. With `ZILL_PUBLIC_URL=http://…` and `NODE_ENV=production`, the login cookie has no `Secure` flag. With `https://…`, it has one.
5. The API's lint, `tsc` and test suite pass. In lean mode, skip the three deploy specs: this task doesn't touch the engine. The OpenAPI file is regenerated and committed.

## Out of scope

- The `/setup` page (T-050) and the installer (T-051).
- A role above teams ("super-admin" is the first account, decision 0002).

## Notes
