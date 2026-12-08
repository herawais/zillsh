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

**Done.** All three acceptance criteria pass. Rebased onto main after T-042 (83aafde); the rebase applied cleanly and `openapi.json` was regenerated, not merged by hand.

**Built:** the `Activity` table (bigint identity ids, the five indexes, team cascade, project/server/actor set null, no foreign key on instance ids) and `src/modules/activity/`: `kinds.ts` (`ACTIVITY_KINDS`, `TOAST_KINDS`, `CHANGE_KINDS`, `LiveEvent`), `live-events.ts`, `activity.service.ts` (`record`, `changed`, `list`, `replay`, `head`, `prune`), `activity.controller.ts` (`GET activity`, `GET events`), `activity.module.ts`, plus `dto.ts` for the OpenAPI classes and query validation. The API records build, removal, backup, restore and bootstrap queued, stage changed, member joined and removed, and the alerts' four kinds; removing a member also sends `changed {kind:'member', id:userId}`, every notification sends `changed {kind:'notification'}`. Contract: `docs/api/events.md`.

**Acceptance criteria:**

1. `test/activity.e2e-spec.ts`, 10 tests, all pass: the plan's eight (team isolation live and on replay; replay after `Last-Event-ID` exact and ordered, then live without repeats, and `?after=` the same; exactly 500 missed rows replay, 501 send `reset`; a removed member's stream closes within 5 s, both by the periodic re-check alone and, on a second API instance with the production 60 s re-check, by the member signal through Redis; the 11th stream of one user gets 429 while another user still connects, and closing one frees a place; "SECRET-LOG" in a failed run's log never reaches the stream or the list), plus one covering each API-recorded kind (stage, backup, scheduled backup with no actor, restore naming production as related, removal, bootstrap, member joined) and one for the 90-day prune. Checked by hand too with curl on the running API: `ready`, a live `activity`, `: ping` after 15 s, and a replay from `Last-Event-ID: 0`.
2. `docs/api/events.md` covers frames, kinds, changed signals, replay, reset, caps, errors and the feeds; `docs/api/openapi.json` regenerated (two paths, `ActivityDto`, `ActorDto`). `docs/api/README.md` lists it, and `logs.md` no longer says there are no server-sent events.
3. Lint clean (0 warnings, Prettier clean). Full suite before the rebase: 31 files, 132 tests passed (with the test server and s3, 55 minutes). After the rebase onto T-042: every file except the three deploy specs (`backup-jobs`, `instance-jobs`, `stage-builds`, which passed in the run before) passed again, 29 files, 133 tests, including `projects`, `stages` and `activity`.

**Choices made here:**

- **`ready` frame (beyond the plan's frames):** a stream opened without a cursor first sends `id: <team's newest id>` + `event: ready`. Without it, a stream that drops before its first activity reconnects with no `Last-Event-ID` and replays nothing. `reset` carries the newest id too, so the reconnect after a reset doesn't reset again.
- **Holding back during replay:** live events that arrive during the replay are sent after it, skipping those the replay already sent (by id; for `ready`/`reset`, ids up to the head).
- **A lost Redis connection ends the stream** (the subscriber doesn't reconnect): `EventSource` reconnects and replays from the database instead of silently missing events. On shutdown `LiveEvents` disconnects every subscriber, which ends every stream, so `app.close()` never hangs on open streams. `subscribe` takes an optional third argument, `onLost`, for this.
- **Caps are in memory, per API process** (10 per user, 1,000 in all), as there is one API process today.
- **`record` throws only if the insert fails;** a failed publish is logged and swallowed (the row is stored; the page catches up). It runs after the caller's transaction commits and after the job is queued, so no event announces something that was rolled back.
- **Messages and links:** messages name branch, project, server, host name and, for a push, the commit subject and short sha ("Build of main on Shop queued: Fix the invoice totals (aaaaaaa)"). Links point at today's v1 pages (`/teams/:t/projects/:p/builds/:b`, `…/instances/:i`, `/teams/:t/projects/:p`, `/teams/:t/servers/:s`, `/teams/:t/members`).
- **`serverId` on project rows only when there is an instance:** the feed rules treat a row with a server and no project or instance as server-level, and a deleted project nulls `project_id`. So `stage.changed` on a branch without an instance carries no server, and no project row can turn into a server alert later.
- **Feed filters never 404:** an unknown or foreign `projectId`/`instanceId` just matches nothing inside the team (a removed instance's history stays readable). Invalid values get 400.
- **`ACTIVITY_RECHECK_MS`** is read in `src/config/config.ts` (default 60000, at least 100); `test/test-env.ts` sets 1000.
- **`setStage` gained a `userId` argument** (the controller passes `me.userId`), for the actor.
- **`ActivityModule` imports the `Membership` repository, not `TeamsModule`,** since `TeamsModule` now imports `ActivityModule` (members' activity); `TeamGuard` resolves from that repository.

**For T-041 (engine):** import `ActivityModule` in `engine-workers.module.ts` and inject `ActivityService`. `record({ teamId, kind, message, link?, projectId?, branch?, instanceId?, relatedInstanceId?, serverId?, actorId? })`; keep messages free of log text; set `serverId` on build, removal, backup and restore rows (with the instance) and leave `projectId` and `instanceId` null on bootstrap rows, so they count as server-level. `changed(teamId, { kind, id, projectId? })` with `id` = the instance, build, server or backup id as `events.md` lists. `prune(days = 90)` returns the number deleted. Call them after your own transaction commits. `AlertsService` already records the server and usage kinds and sends `changed notification`, so `runFailed` needs nothing more.

**For T-044 (web):** read `docs/api/events.md`. Listen with `addEventListener` for `activity`, `changed` and `reset` (`ready` can be ignored). For a new `EventSource` after the tab was hidden, pass `?after=<last activity id seen, or the id of ready/reset>`; `Last-Event-ID` covers `EventSource`'s own reconnects and passes through `/api`. A non-200 answer (404 removed, 429 cap, 503 Redis) leaves the `EventSource` closed: open a new one after a pause. `changed` frames have no id and are not replayed; refresh once on every (re)connect. `TOAST_KINDS` is listed in `events.md`.

**For the owner:** `docs/architecture/domain-model.md` (api-owned) has no Activity entry yet; I was asked not to edit outside `apps/api/`, `docs/api/` and this file, so it's a follow-up. Open decision 22's record ("polling only") is also yours to update, as the design says.
