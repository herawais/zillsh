---
id: T-054
title: The name Zillsh everywhere people read it
area: web
status: done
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

### What was done

I matched `\bZill\b` with a word boundary, skipping `X-Zill-Signature`. That match already misses `ZILL_`, `zill-`, `@zill/` and `zill_`. Then I read all 155 replacements in 76 files in a word diff.

- **Dashboard** (`apps/web/`):
  - the header's mark and the auth layout
  - page titles: `default: "Zillsh"`, `template: "%s · Zillsh"`
  - "Set up Zillsh", "Log in to Zillsh", "Zillsh's public key", "Install Zillsh's key", and "By Zillsh" on activity rows
  - every description and help text that names the product, and the comments
  - the unit tests (app header, activity list, confirm dialog) and the e2e specs (`auth.setup`, `helpers`, `layout`, `shell`, `teams`) follow
- **API and engine** (`apps/api/`):
  - run logs: "Zillsh could not run the playbook: …", "Interrupted: Zillsh restarted during this run", "Zillsh: building staging with a fresh database: …"
  - "Zillsh could not write to this storage: …"
  - OpenAPI's title "Zillsh API" and its descriptions
  - the webhook's `User-Agent: Zillsh`, and the comments
  - the specs that look for these strings follow
  - `docs/api/openapi.json` regenerated, and the web client `schema.d.ts` regenerated from it. The client also picks up T-052's overview types, which hadn't been generated into it yet; T-053 needs them anyway.
- **Docs:** `README.md`, every `AGENTS.md` (root, `apps/api`, `apps/web`, `infra/ansible`), and everything under `docs/` except finished task files: architecture, decisions, roadmap, API docs, superpowers spec and plan.
  - Decision 0001's Name row now records the rename and which identifiers keep `zill`.
- **Root files, text only:** `LICENSE` ("Zillsh contributors"), `.env.example`'s comments, and the comments in `compose.dev.yml`, `compose.prod.yml` and `infra/docker/testserver.Dockerfile`. These are outside the web area, but criterion 1 needs them clean, and no value changed.
- `install.sh` was already Zillsh after T-051 and is unchanged.

### One compatibility point

The dashboard reads the staging line from a build's log to explain "fresh database" (`apps/web/src/lib/build-database.ts`). Builds that ran before this change keep "Zill: building staging …" in their stored logs. The parser therefore reads both `Zill:` and `Zillsh:`, and a unit test covers an old log.

### "Zill" left on purpose

Running `git grep -n -w Zill` now finds only these:

| Where | Why |
|---|---|
| `X-Zill-Signature`: `delivery.ts`, its OpenAPI description (`openapi.json`, `schema.d.ts`), `webhook-settings.tsx`, `roadmap.md` | A header that webhook receivers verify: an identifier the task keeps |
| `apps/web/src/lib/build-database.ts` and its test | They read the old "Zill:" line in logs from before the rename |
| `docs/decisions/0001-foundations.md`, the Name row | It records the old name and the rename |
| `infra/ansible/roles/` and `playbooks/`, 19 lines | Templates and comments, kept as the task says. They also include task names and failure messages that show in run logs: "Bootstrap a Zill-managed server", "Create Zill's directories", "Prepare Postgres's home for Zill's tasks", "Zill supports Ubuntu …", "Zill installs rclone / Mailpit / wkhtmltopdf on …". The leave for this task covers the API, engine and docs, not Ansible. **Proposed follow-up for the ansible area:** rename those task names and messages, leaving templates alone. |
| `infra/ansible/tests/`: the sample module's manifest ("Zill sample", its summary), the fixture's README, and the fixture commits' author "Zill fixtures" | Test data published to the test servers' git server and installed in test instances. Ansible area, nothing reads it as the product's name |
| `docs/tasks/T-001` to `T-053`, 18 files, and this task's own text | Records of finished work, kept as the task says |

### Evidence

All commands ran from the worktree with `dc` = `docker compose -f compose.dev.yml`.

1. **The grep:** `git grep -n -w Zill`, outside finished task files and the identifiers above, finds only the rows of the table.
2. **Web** (`dc run --rm dev …` in `apps/web`):
   - `pnpm lint`: exit 0
   - `pnpm test`: 44 files, 156 tests pass, including the old-log case
   - `pnpm build`: exit 0
   - `tsc --noEmit`: exit 0
3. **API** (with `testserver` and `s3` up):
   - lint: 0 warnings, 0 errors
   - `tsc --noEmit`: exit 0
   - `vitest run` without `instance-jobs`, `backup-jobs` and `stage-builds`: **34 files, 169 tests pass**
   - **Lean mode:** those three deploy specs were skipped, because only strings changed. `stage-builds.spec`'s expected string was updated with the rest.
   - The first run on the new test server had the known ordering failure: `devtools.e2e-spec`'s mail test ran before `server-bootstrap.spec` had installed Mailpit, and failed at the Mailpit call. The full rerun passed.
4. **Browser:** a fresh stack (`dc down -v`, then up), then `npx playwright test --project=setup --project=chromium`: **16 passed (3.1 min)**. These include "Set up Zillsh", the "Zillsh" header link (`shell.spec`) and "Log in to Zillsh" (`teams.spec`). The setup screenshot `apps/web/test-results/setup/valid-token.png` shows "Zillsh" above "Set up Zillsh".
5. `pnpm --filter @zill/api openapi` and `pnpm --filter @zill/web api:generate`: regenerated and committed.
