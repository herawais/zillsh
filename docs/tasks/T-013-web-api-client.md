---
id: T-013
title: API client, forwarding and end-to-end tests
area: web
status: todo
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
