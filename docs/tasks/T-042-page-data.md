---
id: T-042
title: Data for the new pages
area: api
status: todo
depends_on: []
---

# T-042: Data for the new pages

## Goal

The API gives the pipeline and instance pages what they show: each build's current step, each instance's memory and last backup, an instance endpoint, and project edits.

## Context

- The plan, **Task 3**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 3 lists them.

## Acceptance criteria

1. `current-step.spec.ts` and the four e2e tests in the plan's Task 3 pass.
2. `PATCH /teams/:teamId/projects/:projectId` keeps the slug and refuses developers.
3. `docs/api/openapi.json` is regenerated; the API's lint and full test suite pass.

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes
