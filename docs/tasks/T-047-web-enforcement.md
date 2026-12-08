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

**In progress (phase 1 of 2).** Waiting for T-044, T-045 and T-046 on `main`; the status stays `todo` until then. Lint, unit tests (91, 33 files), `tsc` over `src/` and `e2e/`, and the build pass. No browser test has run yet.

- **On the kit:** the teams list at `/` (a List page), New team (the Form template, Cancel then Create team), and the invite page (the auth layout, with the kit's page header, a form section and the form footer).
- **`/` lists the user's teams** rather than opening the first one, as the plan's "teams list `(app)/page.tsx` as a `ListPage`", paginated in phase 2, asks. T-015's criterion holds: after setup, the list asks for a first team, and creating Ops lands on it. Specs that relied on the redirect open Ops from the list with `openTeam(page)`. The owner may prefer the redirect kept and the list elsewhere; that would revert `14113c9` and move the page.
- **Lint:** `no-restricted-imports` refuses `components/ui/*` in `src/app/**/page.tsx` and `layout.tsx`. It flags exactly the three pages T-045 and T-046 replace, listed as exceptions until they land.
- **`e2e/layout.spec.ts`** (draft, not run), in a `layout` project after `backups`. Besides the plan's checks, the alignment covers toolbars and list cards (the owner's catch on Projects against Servers), measured against the header's visible edges: the Zill mark and the user menu.
- **Phase 2:** the Activity page on server-side search, filters and the pager with `?projectId=`/`?instanceId=`; teams and a server's runs paginated; the exception list emptied; the full suite.
