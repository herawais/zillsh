---
id: T-041
title: Activity at engine transitions
area: engine
status: todo
depends_on: [T-040]
---

# T-041: Activity at engine transitions

## Goal

Builds, removals, backups, restores and bootstraps record their outcomes, and the open dashboard hears about status changes and build steps as they happen.

## Context

- The plan, **Task 2**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 2 lists them.

## Acceptance criteria

1. `step-signal.spec.ts` proves the throttle (first TASK line, at most once per 3 s, a trailing emit, other lines ignored).
2. `instance-jobs.spec.ts` shows `build.queued`, `build.started`, `build.succeeded` in order for a real deploy, `build.failed` for an unknown key, `instance.removed` for a removal.
3. `backup-jobs.spec.ts` shows `backup.succeeded` and `restore.succeeded`, and the daily prune keeps 90 days of activity.
4. The API's lint and full test suite pass.

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes
