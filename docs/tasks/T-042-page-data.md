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

### What was built

- `src/modules/projects/current-step.ts`: `currentStepOf(log)` returns group 1 of the last line matching `/^TASK \[(?:[\w-]+ : )?(.+?)\]/m` in the log's last 64 KB, or null.
- `BuildDto.currentStep`, set from the run's log only while the run is `running`. Every endpoint that returns a `BuildDto` has it: the build list, a build, a queued build, `BranchDto.latestBuild` and `currentBuild` below.
- `InstanceDto.memoryUsed`, `memoryLimit` and `lastBackupAt` (one extra query per instance).
- `GET /teams/:teamId/instances/:instanceId` in `src/modules/projects/instances.controller.ts`, served by `ProjectsService.getInstance`.
- `PATCH /teams/:teamId/projects/:projectId` (`UpdateProjectDto`, `ProjectsService.update`).

### How each criterion was verified

1. `current-step.spec.ts` (3 tests) and the four new tests at the end of `test/projects.e2e-spec.ts` were written first and failed (missing module; `currentStep` undefined; the new instance fields missing; 404 for the instance route; 404 instead of 403 for PATCH). After the change they pass: `vitest run src/modules/projects/current-step.spec.ts test/projects.e2e-spec.ts test/stages.e2e-spec.ts` gave 21 passed.
2. The PATCH test checks: a developer gets 403 and an outsider 404. Bad bodies get 400: an empty or 65-character name, a non-repository `gitUrl`, a `gitUrl` starting with `--`, and the unknown fields `slug` and `odooVersion`. A clash gets 409. Its own current name gets 200. An admin rename that also changes the repository returns `slug: 'acme-addons'`, the same deploy key and webhook URL, and the same host names on every branch. The database row shows the new name and repository with the old slug.
3. `pnpm --filter @zill/api lint`: 0 warnings, 0 errors. `pnpm --filter @zill/api openapi` regenerated `docs/api/openapi.json`, committed with the change. Full suite, with `testserver` and `s3` up: **31 files, 128 tests passed** (56 minutes, mostly the stage, backup and deploy tests against the test server).

### New fields, for the web authors (T-045, T-046)

- **`BuildDto.currentStep: string | null`.** The playbook task the build is at, for example `"Install the Python packages of Odoo and the repository"`. Non-null only while `status === 'running'` and the log has a `TASK [...]` line. Otherwise null, including while queued.
- **`InstanceDto`** (on each `BranchDto.instance`) gains:
  - `memoryUsed: number | null`: bytes, the instance's latest reading from the last 5 minutes. Null when there is none (no collector yet, or a stale one).
  - `memoryLimit: number`: always `2147483648`.
  - `lastBackupAt: string (date-time) | null`: `createdAt` of the instance's latest backup with status `success`, the same time the Backups list shows.
- **`GET /teams/{teamId}/instances/{instanceId}` → `InstanceDetailDto`.** Open to every member of the team; 404 outside it, or for an unknown id. Fields:
  - everything in `InstanceDto` above (`id`, `hostname`, `url`, `status`, `serverId`, `memoryUsed`, `memoryLimit`, `lastBackupAt`)
  - `stage`; `branch` (the branch name); `projectId`; `projectName`; `serverName`
  - `odooVersion`; `pythonVersion: '3.10' | '3.12'`
  - `database: 'zill_<instance id>'`
  - `currentBuild: BuildDto | null`
- **`PATCH /teams/{teamId}/projects/{projectId}`** with body `UpdateProjectDto { name?: string /* 1–64 */; gitUrl?: string }`. Returns 200 with a `ProjectDto`, the same shape as GET, so a settings form can reset from it. Errors:
  - 400 for a value that fails creation's checks, or for any other field (`slug`, `odooVersion` and `serverId` cannot be changed)
  - 403 for developers; 404 outside the team
  - 409 when the name is taken
  - an empty body changes nothing and returns 200

### Choices (the plan left these open)

- **`currentBuild` is the branch's latest build** of any status, the same build as `BranchDto.latestBuild`. It is not `Instance.currentBuildId`, the last successful deploy. The mockup's Current build card has a status pill, and `currentStep` only exists while a build runs, so the Overview should show a deploy in progress or a failure. The deployed build is still on the Builds tab.
- **Name clashes:** a name is taken when another project in the team has the same name (trimmed, ignoring case), or a slug equal to this name's slug.
  - Creation uses the same check (before, only the slug was checked), so a rename can never leave two projects with one name.
  - A renamed project keeps its old slug reserved: in the test, "Acme Addons" cannot be created after that project is renamed "Acme Renamed".
  - Two renames to the same new name at the same moment are not serialized. The slug, which Postgres keeps unique, never changes, so the worst case is two projects showing the same name.
- **A changed `gitUrl` applies from the next build.** The engine passes `project.gitUrl` on every deploy (`instance-jobs.ts`), and `ansible.builtin.git` repoints `origin` when the URL differs (`set_remote_url`). Running instances keep their checkout until then. The deploy key stays the same, so a new SSH repository needs that key added.
- **The developer 403 comes from TeamGuard** before the project lookup, as on the other owner-and-admin routes. A developer gets 403 even for a project id that doesn't exist.
- **The instance route** is tagged `projects` in the OpenAPI file, next to the branch data it extends.
- **Nothing is recorded** for a PATCH, as the plan says.

### For whoever merges with T-040

This branch touches `projects.service.ts`:
- `toBuild`, `create` (one line), `toBranch` and `toInstance`
- new methods `update`, `getInstance`, `refuseTakenName` and `latestBuild`

It also touches `projects.controller.ts` (a new PATCH route), `projects.module.ts` (the new controller) and `docs/api/openapi.json`. If `main` moves first, rebase and regenerate `openapi.json` rather than hand-merging it.
