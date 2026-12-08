---
id: T-043
title: Layout kit, header and the simple pages
area: web
status: todo
depends_on: []
---

# T-043: Layout kit, header and the simple pages

## Goal

Every screen gets built from one kit of templates with fixed positions, the dashboard gets its Heroku-style header, look and fonts, and the servers, team settings and auth pages move onto the kit.

## Context

- The plan, **Task 4**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 4 lists them.

## Acceptance criteria

1. The five unit tests in the plan's Task 4 pass.
2. Servers, a server, team settings (General, Members, Backup storage, Notifications) and the auth pages use the kit; old Members and Settings URLs redirect.
3. Lint, unit tests and the build pass; the full e2e suite passes on a fresh stack (run only when the owner says the machine is free).

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes
