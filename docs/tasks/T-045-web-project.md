---
id: T-045
title: Project record: pipeline, builds, backups, activity, settings
area: web
status: todo
depends_on: [T-042, T-043, T-044]
---

# T-045: Project record: pipeline, builds, backups, activity, settings

## Goal

A project opens on its pipeline: stage columns of live branch cards, with tabs for builds, backups, activity and settings, on the kit's fixed positions.

## Context

- The plan, **Task 6**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 6 lists them.

## Acceptance criteria

1. The five e2e tests in the plan's Task 6 pass, including a card moving from Building to Running without a navigation.
2. Every v1 criterion the touched specs proved is still proven. The Projects list and New project pages are on the kit, built like the Servers list (owner's review).
3. Lint, unit tests and the build pass; the full e2e suite passes on a fresh stack (run only when the owner says the machine is free).

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes
