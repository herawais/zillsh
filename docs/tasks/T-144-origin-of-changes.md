---
id: T-144
title: A change's Origin names the host the dashboard was asked at
area: api, web
status: done
depends_on: [T-143]
---

# T-144: A change's Origin names the host the dashboard was asked at

## Goal

The owner, 2026-12-24: T-143's rule that changes come from the dashboard's own pages reads `Sec-Fetch-Site`, which a browser sends only to an address it trusts (HTTPS, localhost). A browser sends `Origin` with every change, over plain HTTP too. The API reads it as well, so the rule holds however the dashboard is reached.

No one who reaches the dashboard today is locked out: by name or by IP address, on any port, straight or behind a proxy that ends TLS.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md) and [apps/web/AGENTS.md](../../apps/web/AGENTS.md).
- `apps/api/src/modules/auth/guards.ts` (`JsonOnlyGuard`), `apps/web/src/app/api/[...path]/route.ts` (the forwarder).
- [docs/api/README.md](../api/README.md), Rules.
- `install.sh` (`setup_nginx`) and `infra/docker/Caddyfile`: what the installer's proxies pass on.

## Deliverables

1. **api:** a change (any method but `GET`, `HEAD`, `OPTIONS`) with an `Origin` header gets 403 unless the `Origin`'s host name is the one the request was sent to: `X-Forwarded-Host` when there is one, else `Host`, or `ZILL_PUBLIC_URL`'s. Host names only: ports and schemes may differ. `Origin: null` gets 403. A request without `Origin` passes as before. The 403's message names both hosts.
2. **web:** the forwarder sets `X-Forwarded-Host` from the `Host` it was asked at, replacing whatever a client sent under that name.
3. **docs:** the rule in `docs/api/README.md`, both briefs, and a sentence for operators with a proxy of their own in the README.

## Acceptance criteria

1. **Fast checks:** the API's lint, `tsc` and prettier, and the dashboard's eslint and `tsc`, pass.
2. **The API's tests** show the rule (`auth.e2e-spec.ts`, `own-origin.spec.ts`): 403 for a sibling host, a look-alike and `null`; a pass for the same name behind a proxy that ends TLS, on another port, by IPv4 and IPv6 address, for `ZILL_PUBLIC_URL`'s host behind a proxy that changes `Host`, for the API's own host when it is called directly, and without `Origin`.
3. **The forwarder's test** shows `X-Forwarded-Host` set from `Host`, a client's own value replaced.
4. **The browser test `auth.spec.ts`** passes.
5. **By hand, in a browser:** the dashboard's own page logs in and out, and a page of a sibling host changes nothing, over plain HTTP by name and by IP address, and through an Nginx with the installer's settings on HTTP, HTTPS and another port.

## Out of scope

- Any change to the session cookie.
- The installer's proxy settings: they already pass `Host` on.

## Notes

**Handed off on 2026-12-24.** Branch `api/T-144-origin-of-changes`, on `main` at `f4f447d`: one commit for the change, one for this file. Nothing is pushed, and the merge is the coordinator's.

**Done:** all three deliverables.

**Checks:**

- **Fast checks:** the API's prettier, lint and `tsc`, and the dashboard's eslint and `tsc`, are clean.
- **The API's tests:** `auth.e2e-spec.ts` (10 tests) and `own-origin.spec.ts` (3 tests) pass. The new test in `auth.e2e-spec.ts` failed before the change: a change with another host's `Origin` got 204.
- **The dashboard's whole Vitest run:** 88 files, 574 tests passed. The forwarder's new test failed before the change: a client's own `X-Forwarded-Host` reached the API.
- **The browser test `auth.spec.ts`,** with its setup project: 7 passed. Its browser is at `http://web:3000` while `ZILL_PUBLIC_URL` is `http://localhost:3200`: another host and another port.
- **By hand, in Chromium, through the dashboard's forwarder** (criterion 5), with the dashboard at `dash.zill.test` and a second page at `shop.zill.test`. In each of the five, the dashboard's own page logged in (200) and out (204), and the other host's page got 403 while the session stayed:
  - plain HTTP, straight to the dashboard, by name (port 3000);
  - plain HTTP by IP address;
  - through Nginx with the installer's `location` block (`Host $host`), on HTTP;
  - the same on HTTPS, with a certificate made for the check;
  - the same on HTTPS at port 8443, where `$host` leaves the port out.

**Not run:**

- **The API's whole suite and the rest of the browser suite.** The change touches only requests that carry `Origin`, and no other test sends one. M33's full test runs both.
- **Caddy.** Its image was not on the machine. It passes `Host` on unchanged by default, and the forwarder's test covers what the dashboard does with it.

**What changes for people who use Zillsh:**

- Nothing, when the dashboard is reached straight, or through the installer's Nginx or Caddy, or through an Ingress.
- **Behind a proxy of their own that changes `Host`,** the dashboard works at `ZILL_PUBLIC_URL`'s host only. At any other name a change, logging in included, gets 403, and the message names the page's host and the host the dashboard was asked at. The fix is in the proxy: pass `Host` on.

**Decisions where the task left a choice:**

- **Host names only, neither port nor scheme.** A session cookie knows no port either, so comparing ports would add nothing, and the installer's Nginx sends `$host`, which has none. The scheme differs behind every proxy that ends TLS.
- **The forwarder takes `Host`, not a proxy's `X-Forwarded-Host`.** Both of the installer's proxies pass `Host` on, and a header a client can also send is not one to pass along.
- **The API trusts `X-Forwarded-Host` when it is called directly.** A page of another site can't send that header: a browser asks first, and the API answers no such question.
- **`ZILL_PUBLIC_URL`'s host always counts,** so a proxy that changes `Host` doesn't lock out an install whose address is set right.
