---
id: T-046
title: Instance record: overview and tabs
area: web
status: todo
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
