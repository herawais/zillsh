---
id: T-050
title: The setup page takes the token
area: web
status: todo
depends_on: [T-049]
---

# T-050: The setup page takes the token

## Goal

The installer's link `/setup?token=…` opens the first-account form. A missing or expired link explains how to get a new one, instead of showing a form that can only fail.

## Context

- [Decision 0002](../decisions/0002-installer-and-setup-token.md).
- T-049's Notes, and `GET /setup` and `POST /setup` in `docs/api/openapi.json`.
- `apps/web/src/app/(auth)/setup/` and `apps/web/src/components/setup-form.tsx`.
- `apps/web/e2e/auth.setup.ts`: how the suite creates its first account.
- Your area's brief, its page layout rules and the kit.

## Deliverables

1. **The setup page reads `?token=` and asks `GET /setup?token=…`:**
   - **Setup not needed:** to `/login`, as today.
   - **No token, or an invalid one:** a card on the auth layout, with no form. The title is "This setup link is invalid or has expired". Without a token it is "Open the setup link the installer printed" instead.
   - **How to get a new link,** in a code block: run the installer again (`curl -fsSL <install.sh URL> | sudo bash`), or run `sudo docker compose -f /opt/zillsh/compose.prod.yml exec api node dist/cli.js setup-token` on the server.
   - **A valid token:** today's form, which sends the token with the account. A 403 on submit switches to the invalid-link card.
2. **No referrer:** the setup page sends no `Referer` (`referrer: "no-referrer"` in its metadata), so the token never leaks to another site.
3. **e2e:**
   - `auth.setup.ts` opens `/setup?token=${process.env.ZILL_SETUP_TOKEN}`.
   - Before it creates the account, it checks that `/setup` without a token, and with a wrong one, shows the right card and no form.
4. Unit tests for the page's three states.

## Acceptance criteria

1. The web lint, unit tests, build and `tsc` pass.
2. On a fresh stack (`dc down -v`, then `up`), the browser projects `setup` and `chromium` pass, the new checks included. Lean mode: no deploy specs.
3. Screenshots of the three states at 1280 px are saved under `apps/web/test-results/setup/` (git-ignored) and named in the Notes, for the owner.

## Out of scope

The installer (T-051), the API (T-049).

## Notes
