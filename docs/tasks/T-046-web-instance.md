---
id: T-046
title: Instance record: overview and tabs
area: web
status: done
depends_on: [T-042, T-043, T-044]
---

# T-046: Instance record: overview and tabs

## Goal

An instance opens on its Overview, with the current build, resources, backups and its activity, and every other tab has its own URL.

## Context

- The plan, **Task 7**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 7 lists them.

## Acceptance criteria

1. The four e2e tests in the plan's Task 7 pass.
2. Every v1 criterion the moved specs proved is still proven.
3. Lint, unit tests and the build pass; the full e2e suite passes on a fresh stack (run only when the owner says the machine is free).

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes

**Done,** in lean mode: built and unit-tested on top of T-045, then proven with it in one browser run of the deploy chain, on a fresh stack: 36 passed in 28.4 minutes, from `setup` through `chromium`, `deploy`, `monitor`, `devtools`, `instance`, `stages` and `backups` to the pipeline's first test, then the `pipeline` project 5 of 5 once T-045's spec was fixed (see T-045's Notes). The `instance` project's four tests, `devtools`, `backups` and `monitoring` all passed in the chain. Lint, the unit tests (143, 42 files) and the build pass. Started by T-046's first agent; finished by the one web agent after T-044 landed.

1. **The plan's tests** (`e2e/instance.spec.ts`, in an `instance` Playwright project after `devtools` and before `stages`):
   - `Overview shows the current build, resources and the instance's activity`
   - `each tab is its own URL and survives a reload`
   - `leaving the Shell tab ends the session (input then gets 409)`
   - `the "⋯" menu lists Remove branch last, in red`
2. **Every check the moved specs made is kept:** `devtools` (tabs as links in the record's Sections, the stage as the header's pill, the hidden tabs' URLs saying why), `backups` (Back up now in the header's "⋯", Download and Restore in the row's "⋯", the typed host name) and `monitoring` passed in the same run.
3. Lint, unit tests and the build: `dc run --rm dev pnpm --filter @zill/web lint|test|build`, and `tsc` over `src/` and `e2e/`.

**Built:**

- **The instance record** in `instances/[instanceId]/`: `layout.tsx` renders `InstanceRecord` (breadcrumb Projects / project / branch; title, stage pill, status pill, URL; Deploy, Open Odoo as the primary action, then "⋯" with Back up now, Change stage…, Copy instance URL, then Remove branch…, red). Each tab is a page: Overview, Builds, Logs, Mail, Shell, Metrics, Backups, Settings. Mail is hidden on production, and Shell for developers there; their URLs say why. `instance-tabs.tsx` is gone.
- **Overview:** the current build (status, commit, deployed when and how, duration, database), resources (server, Odoo and Python, database, a memory bar, a CPU line from the metrics endpoint over the last hour), a backups summary with Back up now, and the instance's `ActivityFeed` (T-044) in the aside, its latest 10, with View all to the team's Activity filtered to it.
- **Builds tab:** T-045's `BuildsList` for the branch's builds, so both Builds tabs read and work alike. **Backups tab:** the toolbar (search, status, the pager) above the list, each finished backup with a "⋯" for Download and Restore…. Both read `?page=`, `?q=` and `?status=` and ask the API for one page (T-048).
- **Settings:** the stage and a danger zone, opening the same dialogs as the menu (`change-stage-dialog.tsx`, `remove-branch-dialog.tsx`).
- **Live:** the record's pages are server-rendered and refresh on every event (T-044); the shell, logs and mail keep their own streams and polling, as before.

**Choices made here:**

- The not-found page moves up a segment, where it catches the layout's `notFound()`, and onto the kit.
- `getInstance()` fetches the instance once per request for the layout and its tabs.
- A running backup reads "Backing up", amber, not green "Running".
- On top of T-045, the shared indeterminate-bar CSS landed twice and is kept once.

**For later (scope frozen):**

- Backups' `q` searches the host name (T-048), the same for every backup of one instance, so the Backups tab's search only matches all or nothing there; an api task could make it search the kind or the date.
- The Overview's backups summary reads the latest 25 backups to find the last good one.

**Outside the web area:** nothing.
