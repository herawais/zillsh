---
id: T-047
title: Team activity and layout enforcement
area: web
status: todo
depends_on: [T-045, T-046]
---

# T-047: Team activity and layout enforcement

## Goal

The team's activity has its own page, and the fixed layout can't drift: lint refuses atoms in page files, and a browser check walks every page.

## Context

- The plan, **Task 8**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 8 lists them.

## Acceptance criteria

1. `e2e/layout.spec.ts` passes on every page listed in the plan's Task 8, including its alignment and empty-state checks; the teams list, New team and invite pages are on the kit.
2. The lint rule is on and passes; `apps/web/AGENTS.md` states the layout rules.
3. The full e2e suite passes on a fresh stack: every v1 criterion and M7's.

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes

**In progress (phase 1 of 2).** Waiting for T-044, T-045 and T-046 on `main`; the status stays `todo` until then. Lint, unit tests (93, 33 files), `tsc` over `src/` and `e2e/`, and the build pass. No browser test has run yet.

- **On the kit:** the teams list (a List page), New team (the Form template, Cancel then Create team), and the invite page (the auth layout, with the kit's page header, a form section and the form footer).
- **`/` opens the team used last** (the team switcher remembers it in a cookie, `zill_team`, which holds only a team id and counts only for a team the user is in), or else the first team. With no team it asks for a first team on the New team form, as T-015 tests. The owner's call, after a first version that put the list at `/`.
- **The teams list is `/teams`**, reached from the switcher's All teams, above New team (formerly Create team). The not-found pages link to it.
- **Lists have a kind:** the page's one primary list (`data-list="primary"`, the default) has the toolbar and, when paginated, the pager; a secondary list in a record's tab (pending invites on Members) is `kind="secondary"`, under a `ListHeading` with its count instead of a toolbar. Both sit in the list card and align.
- **Lint:** `no-restricted-imports` refuses `components/ui/*` in `src/app/**/page.tsx` and `layout.tsx`. It flags exactly the three pages T-045 and T-046 replace, listed as exceptions until they land.
- **`e2e/layout.spec.ts`** (draft, not run), in a `layout` project after `backups`. Besides the plan's checks, the alignment covers toolbars and list cards (the owner's catch on Projects against Servers), measured against the header's visible edges: the Zill mark and the user menu.
- **Specs:** as on `main`, plus `/` opening the team used last and falling back to the first (`teams.spec.ts`), and All teams (`shell.spec.ts`).
- **Phase 2:** the Activity page on server-side search, the project and kind filters (`?kind=` takes a kind or its group, added to the API by the owner) and the pager, reading `?projectId=`/`?instanceId=`; `/teams` and a server's runs paginated; the exception list emptied; the full suite.
