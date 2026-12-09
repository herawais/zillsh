---
id: T-054
title: The name Zillsh everywhere people read it
area: web
status: todo
depends_on: [T-051]
---

# T-054: The name Zillsh everywhere people read it

## Goal

The product is called **Zillsh** (owner, 2026-12-09), but the dashboard, the docs and the messages still say "Zill". After this task, everything a person reads says Zillsh, and nothing that a running install or server depends on changes.

## Context

- The owner's rule: the name is Zillsh (also written ZillSH), never just "Zill".
- `git grep -n -w Zill` lists every place.

## Deliverables

The owner allows this task to edit outside the web area: the API and engine's messages, and the docs.

1. **The dashboard** (`apps/web/`):
   - The header's mark and the auth layout read "Zillsh".
   - Page titles become `%s · Zillsh`.
   - Every text that names the product says Zillsh: "Set up Zillsh", "Log in to Zillsh", "Zillsh's public key", "By Zillsh" on activity rows, and the rest.
   - The unit and e2e tests that look for that text follow it.
2. **API and engine messages** a person sees: run logs, error messages and OpenAPI descriptions, for example "Zillsh could not run the playbook" and "Interrupted: Zillsh restarted during this run". The webhook's `User-Agent` becomes `Zillsh`. Regenerate `docs/api/openapi.json`.
3. **The docs:**
   - `README.md`, every `AGENTS.md`, and everything under `docs/` except finished task files (T-001 to T-053), which stay as records.
   - "Zill" as the product's name becomes "Zillsh".
4. **Not renamed:** these are identifiers that existing installs, servers, webhook receivers or scripts depend on, so they stay as they are:
   - `ZILL_*` variables
   - the `X-Zill-Signature` header
   - `@zill/*` packages
   - the compose projects (`zill-prod`)
   - `zill-odoo@` units and `/opt/zill` on managed servers
   - the `zill_test` database
   - the `zill.test` domain
   - Ansible's templates and comments, since changing them would rewrite files on every managed server

## Acceptance criteria

1. `git grep -n -w Zill`, outside finished task files and the identifiers above, finds nothing.
2. The web lint, unit tests, build and `tsc` pass. The API's lint, `tsc` and suite pass, without the deploy specs (lean mode: only strings change).
3. The browser projects `setup` and `chromium` pass on a fresh stack. T-053's full run covers the rest.
4. The Notes list any "Zill" left on purpose, with the reason.

## Out of scope

- Renaming identifiers.
- A new logo.
- The `zillsh_` wordmark style. The mark is plain text "Zillsh" until the owner provides a design.

## Notes
