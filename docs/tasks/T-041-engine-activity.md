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

**Done.** All four acceptance criteria pass.

**Built:**

- `processors/step-signal.ts`: `StepSignal(emit, minIntervalMs = 3000)` with `line(text)`, as the plan gives it, plus `close()`.
- `PlaybookRuns.execute` takes an optional `{ onStep }`. The deploy wires it to `changed {kind:'build', id, projectId}`.
- The activity rows:
  - `InstanceDeploy`: `build.started` once the run is claimed and its rows are loaded; `build.succeeded` or `build.failed` after the run ends.
  - `InstanceRemove`: `instance.removed` or `instance.removal_failed`.
  - `InstanceBackup`: `backup.succeeded` or `backup.failed`.
  - `InstanceRestore`: `restore.succeeded` or `restore.failed`.
  - `ServerBootstrap`: `server.bootstrap_succeeded` or `server.bootstrap_failed`.
- Who and where:
  - The actor of every row is the run's `created_by`, so it is null for a push or the backup schedule.
  - Build, removal, backup and restore rows carry project, branch, instance and server. Bootstrap rows carry only the server, so they count as server-level.
- `changed` signals:
  - `instance` on every instance status change: deploying, running and failed in deploys and restores, and failed in removals.
  - `server` when a bootstrap sets the server's status.
  - `backup` on every backup status change: running, success and failed.
- `ActivityModule` is imported in `engine-workers.module.ts`.
- The daily prune job also calls `ActivityService.prune()` (90 days).

**Acceptance criteria:**

1. **`step-signal.spec.ts`, 5 tests, all pass.** It failed first because the module did not exist.
   - The first TASK line emits.
   - 100 TASK lines over 10 s (fake timers) emit exactly at 0, 3, 6, 9 and 12 s.
   - A TASK line during the interval gives one emit exactly when the interval ends, and no more after.
   - Other lines (PLAY, ok:, RUNNING HANDLER, an indented `TASK [`, PLAY RECAP) never emit, nor cause a trailing emit.
   - `close()` drops a pending trailing emit.
2. **`instance-jobs.spec.ts` passes** (8.7 min, a real deploy).
   - The first deploy's instance activity is exactly `build.queued`, `build.started`, `build.succeeded`. The last links to the build, with the owner as actor and the server set.
   - The unknown-key deploy has `build.queued`, `build.started`, `build.failed`.
   - Both removals end with `instance.removal_queued`, `instance.removed` (actor and server set), still readable after the instance is gone.
   - Also checked:
     - The bootstrap's `server.bootstrap_succeeded` row has no project and no instance.
     - One `changed server` and two `changed instance` (deploying, running) arrive.
     - More than 2 `changed build` signals arrive for the first build, each more than 1 s apart, with `projectId`. The throttle is 3 s; the log write before each signal adds jitter.
     - No event contains a task header, `PLAY RECAP` or a key.
3. **`backup-jobs.spec.ts` passes** (8 min).
   - The instance's rows are exactly `backup.queued`, `backup.succeeded`, `restore.queued`, `restore.succeeded`, each with the owner as actor, the server, and no related instance.
   - A new test runs the daily prune job (`metrics.prune` through `EngineProcessor.process`). It deletes a 91-day-old row and keeps an 89-day-old one.
4. **Lint and the full suite pass.**
   - Lint: 0 warnings, and Prettier is clean.
   - Full suite with the test server and s3: 33 files, 145 tests passed in 49 min. That includes `server-bootstrap.spec.ts` (bootstrap rows: succeeded, failed, none for a skipped job) and `stage-builds.spec.ts` (the staging copy's `build.succeeded` names production as related).
   - A first full run was killed by the owner's Docker restart; this was the rerun.
   - The suite ran on the branch before I rebased onto `3a5328c`. Main's new commits change nothing under `apps/api/`, only web, docs and web dependencies in `pnpm-lock.yaml`. After the rebase, the build, lint and the unit specs pass again.

**Choices made here:**

- **`claim()` returns who queued the run.** It returns `{ actorId } | null` instead of a boolean, read with `RETURNING created_by` in the same `UPDATE`, so no extra query.
- **The step signal waits for the log.** `RunLog` writes in batches every second. A signal sent at the moment of the `TASK [` line could make the page refetch before the new step is in `runs.log`, and then show the old step for the whole of a long task. So each emit first calls `log.flush()` and signals once that write is done (no signal if the write fails).
- **`StepSignal` uses only timers** (no wall clock, which jumps when the Mac sleeps). `close()` runs when the playbook ends and drops a trailing emit not yet made: the outcome's own `changed` and activity follow at once.
- **The prune uses the existing daily job.** `metrics.prune` now prunes activity too, so there is no new job name or scheduler. I updated its comment in `jobs.ts`. I also moved the `METRICS_COLLECT` comment, which sat above `BACKUP_SCHEDULE`, back to its constant.
- **Messages, in the API's style:**
  - "Build of main on Shop started / succeeded / failed"
  - "Instance of main on Shop removed", "Removal of main on Shop failed"
  - "Backup of main on Shop succeeded / failed", or "Scheduled backup of …"
  - "Restore into main on Shop succeeded / failed"
  - "Bootstrap of server Box succeeded / failed"
- **Links:**
  - Builds link to the build page.
  - Backups, restores and a failed removal link to the instance page.
  - `instance.removed` links to the project page, since the instance page is gone.
  - Bootstraps link to the server page.
- **Order in each transition:** the state update, then `changed`, then `AlertsService.runFailed` on a failure, then `record`. `record` throws only when its insert fails, so recording last means such a failure skips nothing after it. `build.started` is the one row recorded before the playbook runs.
- **A restore names the backup's source instance as related** when it is not the target, as the API's `restore.queued` does.
- **Jobs whose rows have vanished** (claimed, but the build, instance or server is gone) record no outcome. The removal's own rows tell that story. Two exceptions:
  - A backup whose instance still exists but whose storage is gone records `backup.failed`.
  - A restore whose instance still exists (the backup is gone, or the instance is being removed) records `restore.failed`.
- **A removed instance gets no `changed instance`:** it no longer exists, and `instance.removed` already tells open pages.

**For the owner:**

- **Possible order race in the api.** `ProjectsService` records `build.queued` after `queue.add`, so a worker that picks the job up at once could record `build.started` before it: claim, five reads and an update against one insert. Unlikely, and the tests don't hit it, because the deploy waits behind the bootstrap. Recording the queued row right after the transaction commits and before enqueueing would remove the race. That is an api change. Other queued kinds can't be overtaken, because their outcomes need a whole playbook run.
- **Interrupted runs record nothing.** `StaleRuns` (the startup sweep) fails runs a restart interrupted without recording `*.failed` or sending `changed`. Out of scope here; a possible follow-up.
- **`tsc` fails on `test/activity.e2e-spec.ts` on main.** `tsc --noEmit -p tsconfig.json` reports lines 28 and 30 (`listen` and `address` do not exist on `App`). Vitest doesn't typecheck, so the suite passes. The file is api-owned and outside my area.
