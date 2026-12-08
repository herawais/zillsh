---
id: T-040
title: Activity log and live event stream
area: api
status: todo
depends_on: []
---

# T-040: Activity log and live event stream

## Goal

The API records each event worth showing a person and pushes it, with lighter change signals, to every open dashboard tab of the team, replaying what a reconnecting tab missed.

## Context

- The plan, **Task 1**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 1 lists them.

## Acceptance criteria

1. Every test listed in the plan's Task 1 passes in `test/activity.e2e-spec.ts`, including: another team's events never arrive, replay after `Last-Event-ID` is exact and ordered, more than 500 missed rows send `reset`, a removed member's stream closes within 5 s, the 11th stream of one user gets 429, and no log text reaches the stream.
2. `docs/api/events.md` describes the frames, kinds, replay, reset and caps; `docs/api/openapi.json` is regenerated and committed.
3. The API's lint and full test suite pass.

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes
