---
id: T-044
title: Live layer, toasts and activity feed
area: web
status: todo
depends_on: [T-040, T-043, T-048]
---

# T-044: Live layer, toasts and activity feed

## Goal

The dashboard updates in place as events arrive, shows Live or Reconnecting in the header, toasts finished jobs and alerts, and offers an activity feed component.

## Context

- The plan, **Task 5**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 5 lists them.

## Acceptance criteria

1. The five unit tests and the three e2e tests in the plan's Task 5 pass.
2. No `AutoRefresh` and no bell polling remain. The `Pager` exists with its three unit tests, and the Servers list and team Members use it with server-side search (T-048).
3. Lint, unit tests and the build pass; the full e2e suite passes on a fresh stack (run only when the owner says the machine is free).

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes
