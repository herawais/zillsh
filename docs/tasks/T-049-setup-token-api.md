---
id: T-049
title: Setup token for the first account
area: api
status: done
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

### What was done

- **Token** (`src/modules/auth/setup-token.ts`, `setup-token.entity.ts`, migration `1796810200774-SetupTokens`): table `setup_tokens` (`token_hash` primary key, `expires_at`, `created_at`). Each token is 32 random bytes in base64url, stored only as its SHA-256, and valid 24 hours. `createSetupToken()` takes the existing setup advisory lock, returns null once an account exists, and otherwise deletes every token before inserting the new one.
- **`POST /setup`** takes `SetupDto` (`NewAccountDto` plus `token`). Inside the locked transaction an existing account is 409, as before. After that, a missing, empty, wrong, expired or used token is 403 "This setup link is invalid or has expired". On success the setup tokens are deleted in the same transaction that creates the account. All of them are deleted, not only the one used, because setup is then closed for good.
- **`GET /setup?token=`** returns `{ needed, tokenValid }`. `tokenValid` means "this token can create the first account now", so it is false without a token and false once `needed` is false.
- **`node dist/cli.js setup-token`** (`src/cli.ts`) opens a plain TypeORM DataSource, not the Nest app, so no engine workers, Redis or logger start. With an account it prints nothing on stdout, "Setup is already done" on stderr, and exits 1. Otherwise it prints `<ZILL_PUBLIC_URL>/setup?token=<token>` on stdout and exits 0. A failure (bad config, database down) prints only the error message on stderr, never a stack trace, and exits 1. An unknown command prints usage and exits 2. It runs no migrations; the app applies those.
- **`ZILL_SETUP_TOKEN`**: when set, `/setup` also accepts that exact value. It is compared in constant time by comparing SHA-256 digests, so the time taken depends on neither value nor length, and it never expires. Config refuses it with `NODE_ENV=production` and never echoes it; an empty value counts as unset. `compose.dev.yml` sets `zill-dev-setup-token` on `api` and `e2e`. To give `api` one more variable, the backend environment got a YAML anchor (`&backend-env`). `dev` doesn't get the variable.
- **Test helpers:** `test/test-env.ts` sets `ZILL_SETUP_TOKEN=zill-test-setup-token` (exported as `SETUP_TOKEN`), and every spec that creates the first account sends it.
- **Cookies:** `secureCookies` is now `ZILL_PUBLIC_URL` starts with `https://`. A new `production` (NODE_ENV) keeps the old meaning, and webhook delivery (`monitoring/delivery.ts`) uses it. The only other readers of `secureCookies` (setup, login, logout, invite accept) set session cookies.
- `docs/api/openapi.json` regenerated. `docs/architecture/domain-model.md` has the setup token in the glossary and the entities.

### Choices

- **`token` is required in the OpenAPI contract, but its absence passes validation.** The task asks for both "a required string" and "a missing token is 403" with the 409 check first. So the generated client always sends it, and a body without it gets the same 403 as a wrong token (or 409 once set up), not a 400. A token over 256 characters is a 400.
- `NewAccountDto` no longer appears in the OpenAPI file because `SetupDto` replaced it. `apps/web/src/lib/api/schema.d.ts` still names it until T-050 regenerates the client.

### Evidence

All commands ran from the worktree with `dc` = `docker compose -f compose.dev.yml`, with `testserver` and `s3` up.

1. **`test/setup-token.e2e-spec.ts`**: 9 tests pass.
   - no token, `''`, a random token, the fixed token plus `x`, an expired token (`expires_at` moved into the past) and a used token (used, users deleted, used again) all get 403 with an identical body and the message
   - the right token gives 201 and empties `setup_tokens`; the next POST is 409, with or without a token; `createSetupToken` then returns null
   - a second token voids the first (403), and the second works (201)
   - the row holds `sha256(token)`, the token appears nowhere in the table, and the lifetime is 24 hours
   - `GET /setup` gives `tokenValid` false without a token, with `''`, with a wrong token and with an expired one; true for a live token and for `ZILL_SETUP_TOKEN`; false once set up
   - Mutation check: with expiry ignored, no voiding, or `secureCookies` back on NODE_ENV, 4 of these tests fail.
2. **The command, in the same spec:** `beforeAll` builds `dist/` with `tsc -p tsconfig.build.json` (about 3 s), then spawns `node dist/cli.js setup-token`.
   - stdout is exactly `${publicUrl}/setup?token=<43 chars>\n` and stderr is empty
   - the printed token creates the account (201)
   - once an account exists: exit 1, stdout empty, stderr exactly `Setup is already done\n`
   - Also checked live against the dev `api` service: `dc exec -T api node apps/api/dist/cli.js setup-token` printed one line, `http://localhost:3100/setup?token=…`, with exit 0
     - `GET /setup?token=<it>` gave `tokenValid: true`
     - POST without a token gave 403 with the message, and with the token gave 201 (cookie `HttpOnly; SameSite=Lax`, no `Secure` over http)
     - the command run again gave `Setup is already done` with exit 1
     - `dc logs api` holds the token 0 times
3. **`src/config/config.spec.ts`**: `ZILL_SETUP_TOKEN` with `NODE_ENV=production` throws "ZILL_SETUP_TOKEN must not be set when NODE_ENV is production" and doesn't echo the value; an empty value is unset.
4. **The cookie flag, in `test/setup-token.e2e-spec.ts`:** the app is booted with `NODE_ENV=production` and `ZILL_SETUP_TOKEN` unset (`vi.stubEnv`), and the account comes from a real token. With `ZILL_PUBLIC_URL=http://203.0.113.7:3000` the login cookie has no `Secure`. With `https://zill.example.test` it has `Secure`. The config spec also covers both cases.
5. **Lint, tsc, suite:**
   - `dc run --rm dev pnpm --filter @zill/api lint`: 0 warnings, 0 errors.
   - `tsc --noEmit -p tsconfig.json`: clean.
   - `vitest run`, excluding `instance-jobs`, `backup-jobs` and `stage-builds`: 33 files, 161 tests pass (73.9 s).
   - **Lean mode:** those three deploy specs were skipped because this task doesn't touch the engine or the playbooks.
   - On a brand-new test server the first run had one failure, `devtools.e2e-spec` "caught mail": that spec ran before `server-bootstrap.spec` had installed Mailpit (the spec's own comment asks for a bootstrapped test server). It passed alone after the bootstrap, and the clean rerun above passed in full.
   - `dc run --rm dev pnpm --filter @zill/api openapi`: regenerated and committed.

### For the next tasks

- **T-050 must merge right after this.** Until then the dashboard's setup form posts without a token and gets 403, so the browser suite can't create its first account. The `e2e` service already has `ZILL_SETUP_TOKEN=zill-dev-setup-token` for `auth.setup.ts`. Regenerate the web client: `POST /setup` now takes `SetupDto`, and `GET /setup` takes `?token=` and returns `tokenValid`.
- **T-051:** the image runs `node dist/cli.js setup-token` from `/app` (`dist/cli.js` is part of the normal build). Exit 0 means stdout is the link. Exit 1 with "Setup is already done" means print only the address. The command doesn't apply migrations, so run it after the stack is healthy. Cookies are `Secure` only when `ZILL_PUBLIC_URL` is `https://`, so the default `http://<address>:3000` install can sign in.
