---
id: T-013
title: API client, forwarding and end-to-end tests
area: web
status: done
depends_on: [T-012]
---

# T-013: API client, forwarding and end-to-end tests

## Goal

The dashboard talks to the API through its own origin, with a client generated from the OpenAPI contract, and web agents can prove their pages work in a real browser.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- [docs/api/README.md](../api/README.md)
- The `e2e` service and pinned Playwright version from T-012
- [open.md](../decisions/open.md): decision 14 (one port)

## Deliverables

- **Forwarding:** `/api/<path>` on the dashboard goes to `ZILL_API_URL` + `/<path>`, with the method, query string, body and status, and every request and response header except hop-by-hop ones and `Host`. That includes `Content-Type` (T-007 refuses non-JSON bodies), `Cookie` and every `Set-Cookie`. It must read `ZILL_API_URL` when the server starts, not when the image is built, so one production image works anywhere.
- **Typed client:** `openapi-typescript` generates `src/lib/api/schema.d.ts` from `docs/api/openapi.json` (script `api:generate`, output committed). `openapi-fetch` provides `src/lib/api/client.ts`, usable from server components (forwarding the incoming cookie) and client components (relative `/api`).
- **End-to-end tests:** `@playwright/test` at the version T-012 pinned, a config for `http://web:3000`, and one smoke test that the home page shows the shell. Tests run in the `e2e` service with `npx playwright test`.
- **The state convention every later spec follows**, written into `apps/web/AGENTS.md`:
  - The suite always starts from a fresh stack. Document the exact commands: `dc down -v`, start the services (the API migrates itself from T-007), then run the suite.
  - The first Playwright project, `setup`, completes the setup page through the UI with fixed test credentials and saves the logged-in state. Every other project depends on it and reuses that account; specs that need more users create them through invites. T-014 writes the `setup` project; until then it is empty.
- **The brief's Commands section** covers the client and the tests.

## Acceptance criteria

1. With the dev stack running, `curl localhost:3000/api/health` from the host returns 200 and `{"status":"ok"}`. The same holds on the dashboard port of a production stack.
2. A test proves the forwarding passes `Content-Type` and `Cookie` to the API and several `Set-Cookie` headers back.
3. `dc run --rm dev pnpm --filter @zill/web api:generate` leaves `schema.d.ts` unchanged.
4. The smoke test passes in the `e2e` service.
5. Lint, unit tests and the build pass.

## Out of scope

Pages that use the API (T-014 onwards).

## Notes

**Done.** All five acceptance criteria were run and pass:

1. `curl localhost:<web port>/api/health` returns 200 and `{"status":"ok"}` on the dev stack and on a production stack built from `compose.prod.yml` (run under its own project name and port so it touched no other stack).
2. `src/app/api/[...path]/route.test.ts` runs the handler against a real HTTP server standing in for the API: `Content-Type`, `Cookie`, method, path, query and body reach it, and two `Set-Cookie` headers come back separately. Breaking the forwarding of either header makes it fail. On the dev stack, setup, `/auth/me`, logout and login also work through `/api` with the cookie the API sets, and a `text/plain` body gets the API's 415.
3. `api:generate` leaves `schema.d.ts` unchanged.
4. The smoke test passes in the `e2e` service, run with the exact fresh-stack commands now in the brief.
5. Lint, unit tests (4) and the build pass.

The branch was rebased on `main` after T-009 merged. Its new servers endpoints changed `openapi.json`, so `schema.d.ts` was regenerated in its own commit. Criteria 1 (dev), 3, 4 and 5 were run again on the rebased branch and pass.

**Choices made here:**

- **Forwarding is a route handler**, not `rewrites()` (their destinations are fixed in the build's routes manifest) nor `proxy.ts` (it buffers request bodies and truncates them above 10 MB). It reads `ZILL_API_URL` on every request. Request bodies are buffered (the API takes small JSON bodies); responses are streamed. Redirects are passed through, not followed.
- **Headers dropped:** hop-by-hop ones and any named in `Connection`, and `Host`. `Content-Length` is set again by `fetch` for the body it sends. On the response, `Content-Encoding` and `Content-Length` are dropped because `fetch` has already decoded a compressed body. Next.js itself splits combined `Set-Cookie` values back into separate headers (`send-response.js`).
- **An unreachable API** gives a 502 with a JSON body in the API's error shape, instead of Next's HTML error page.
- **One client file:** `api` (relative `/api`) for client components and `serverApi(cookie)` for server components, which calls `ZILL_API_URL` directly. The caller passes the cookies, so `client.ts` does not import `next/headers` and stays importable from client components.
- **Vitest** now also picks up `src/**/*.test.ts`; Node-side tests opt in with `// @vitest-environment node`.
- **Playwright:** a `setup` project matching `e2e/*.setup.ts` (empty for now) and a `chromium` project that depends on it. Traces are kept for failed tests. `test-results/`, `playwright-report/` and `e2e/.auth/` are git-ignored.

**Outside the web area:** only `pnpm-lock.yaml`, the shared lockfile, and only its `apps/web` importer. `openapi-typescript` brings `supports-color` 10, so pnpm re-resolved that optional peer for the web's existing babel, eslint, next and shadcn entries; that is most of the diff. No new package has an install script, so `pnpm-workspace.yaml` is unchanged.

**For T-014:**

- Write the `setup` spec as `e2e/<name>.setup.ts`, save the state with `page.context().storageState({ path: "e2e/.auth/<file>.json" })`, and add that path as `storageState` to the `chromium` project in `playwright.config.ts`. It is not set yet because Playwright fails when the file does not exist.
- Setup takes `NewAccountDto`: `name`, `email` and a `password` of at least 12 characters.
- `npx playwright test` in the `e2e` service prints an npm update notice; it is harmless.
- The API marks the session cookie `Secure` when `NODE_ENV=production`, as in the production image. Browsers keep it over plain HTTP only on `localhost`, so the README's advice to put a TLS proxy in front matters for logging in. The dev stack is unaffected.
