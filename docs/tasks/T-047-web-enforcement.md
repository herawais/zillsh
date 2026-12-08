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
