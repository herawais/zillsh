---
id: T-052
title: Team overview data
area: api
status: done
depends_on: []
---

# T-052: Team overview data

## Goal

One request gives the team's home page what it shows: what needs attention, how production is doing, and the state of the servers (roadmap, M8).

## Context

- The roadmap's M8 section, "Team overview dashboard".
- These already compute parts of the answer; reuse them rather than writing the queries again:
  - `InstanceDto`, with `memoryUsed`, `memoryLimit` and `lastBackupAt` (T-042)
  - `Alert`, open when `resolved_at` is null
  - `Server.status`, and the server metrics in `apps/api/src/engine/metrics/metric.entity.ts`
  - the builds list
- Your area's brief.

## Deliverables

**`GET /teams/:teamId/overview`,** readable by every member, scoped to the team (another team's id gets 404). It returns:

- **`attention`:** what needs a person, newest first, at most 25 items, plus `attentionTotal`. Each item has a `kind`, `message`, `since`, a dashboard `link`, and the ids it concerns (project, branch, instance, server). The kinds:
  - **`build.failed`:** a branch whose latest build failed. A later successful build clears it.
  - **`server.failed`:** a server whose bootstrap failed (status `failed`).
  - **`alert.unreachable`, `alert.disk`, `alert.memory`:** each open alert, with the server's name in the message.
- **`production`:** each instance of a production branch, at most 25, plus `productionTotal`, ordered by project name. Each has its project's id and name, the branch, the URL, `status`, `memoryUsed`, `memoryLimit` and `lastBackupAt`, computed as `InstanceDto` does.
- **`servers`:** each server, at most 25, plus `serversTotal` and a count per status, ordered by name. Each has its name, `status`, and its latest CPU, memory and disk readings from the last 5 minutes, null when there are none.
- **`counts`:** projects and instances.

The page reads recent activity from the existing activity endpoint, so this answer doesn't repeat it.

`docs/api/openapi.json` regenerated, and `docs/api/README.md` describes the endpoint.

## Acceptance criteria

1. `test/overview.e2e-spec.ts` passes with seeded rows, and proves:
   - a failed latest build is listed, and a success after it clears it
   - a failed bootstrap and each open alert kind are listed, and resolved alerts are not
   - production lists only production instances, with memory and last backup
   - servers carry their latest readings, null when they are older than 5 minutes
   - the totals stay right past 25 rows
   - another team's rows never appear, and another team's id is 404
2. The request costs a fixed number of queries, whatever the team's size. The Notes say how many.
3. The API's lint, `tsc` and test suite pass, without the three deploy specs (lean mode; no engine change). The OpenAPI file is regenerated and committed.

## Out of scope

- The page (T-053).
- New alert kinds.
- Backup failures as attention items: the production rows' last backup shows them. A future task can add them.

## Notes

### What was done

- **`GET /teams/:teamId/overview`**, in a new `overview` module (`src/modules/overview/`). `TeamGuard` lets every member read it, and anyone else gets 404. It returns `attention` and `attentionTotal`, `production` and `productionTotal`, `servers`, `serversTotal` and `serversByStatus`, and `counts`. Each list holds at most 25 rows, and its total counts them all. The fields are described in `docs/api/README.md`, "The team overview".
- **Reuse instead of repeating the queries:**
  - **Instance usage:** T-042's memory-in-use and last-backup query is now `instanceUsage()` in `src/modules/projects/instance-usage.ts`. It runs once for any number of instances (`unnest` of ids and servers), with the same subqueries as before.
    - `toInstanceDto()` there builds an `InstanceDto` (URL from the team's TLS, `MEMORY_LIMIT`, usage).
    - `ProjectsService.toInstance` now calls both for one instance, so its behaviour is unchanged. The overview calls them once for its production rows.
  - **Alert wording:** the open-alert message is one exported function, `openAlertMessage()` in `alerts.service.ts`, used by notifications and activity as before, and by the overview.
  - The failed-build and failed-bootstrap messages match the failure notifications: "Build of main on Shop failed" and "Bootstrap of server web-1 failed".

### How the parts are computed

- **`build.failed`:** a branch whose latest *finished* build, by created time, has a run with status `failed`.
  - Only builds whose run is `success` or `failed` count, so a queued or running rebuild keeps the failure listed. A later successful build clears it. This was changed after review; at first any later build cleared it.
  - `since` is when the failed run finished. The link opens the build. The item carries the branch's instance and server when it has one.
- **`server.failed`:** a server with status `failed`. `since` is when its last `server_bootstrap` run finished, or when the server was added. The link opens the server.
- **`alert.*`:** each alert with `resolved_at` null, on a server of the team. `since` is `opened_at`. The message names the server.
- **`production`:** instances of `production` branches, ordered by project name, with `InstanceDto`'s fields plus `projectId`, `projectName` and `branch`.
- **`servers`:** ordered by name, each with its latest *server* reading (`instance_id` null) of the last 5 minutes: `readingAt`, `load1` (the CPU reading), and memory and disk, used and total. All of these are null without such a reading. `serversByStatus` counts all of the team's servers per status, with zeros included, and `serversTotal` is their sum.
- **`counts`:** the team's projects and instances.

### Evidence

All commands ran from the worktree with `dc` = `docker compose -f compose.dev.yml`, with `testserver` and `s3` up.

1. **`test/overview.e2e-spec.ts`: 8 tests pass.** It seeds rows in SQL as the API and the engine leave them.
   - **Empty team:** a developer (not only the owner) gets empty lists and zero counts.
   - **Failed build:** the branch's latest build failed, so it is listed with its message, link, project, branch, instance and server. A branch with a failure followed by a success is not listed. A success after the failure clears it, and the total goes to 0.
   - **Rebuild in progress (after review):** a failed build followed by a queued build, then a running one, stays listed. A success then clears it. Without the finished-builds filter, this test fails.
   - **Bootstrap and alerts:** a failed bootstrap and open `unreachable`, `disk` and `memory` alerts are listed newest first, with their messages and server links. Two resolved alerts are not. `since` for the bootstrap is when its run finished.
   - **Production:**
     - only the two production instances are listed, ordered by project; development and staging are left out
     - memory is the latest reading of the last 5 minutes (7000, not the older 9000); a reading older than 5 minutes gives null
     - `lastBackupAt` is the newest successful backup, and a newer failed one is ignored; with no backup it is null
     - `memoryLimit` is 2147483648 and the URL is `http://…`
   - **Servers:** the latest server reading of the last 5 minutes. An instance's newer reading on the same server is not taken. A server whose only reading is 6 minutes old gets nulls. Counts per status are checked.
   - **Past 25 rows:**
     - 31 servers (30 of them failed) and 30 projects, each with a production instance whose build failed
     - attention returns 25 of a total of 60
     - production returns 25 of 30, P01 to P25 in order, each with its memory
     - servers returns 25 of 31; by status, 30 failed and 1 ready
     - counts: 30 projects, 30 instances
   - **Isolation:** the other team (inserted in SQL; the owner isn't a member) has a failed server, an open alert, a reading, a production instance and a failed build. None of it appears in team A's answer: team A's JSON contains neither "theirs" nor "Other shop". The other team's id gets 404, so does a random UUID, and a request without a session gets 401.
   - **Mutation check:** I broke the service five ways, one at a time: resolved alerts let through, servers not scoped to the team, no 5-minute window, usage fetched once per instance (N+1), and any failed build counted instead of the latest. Each made exactly the matching test fail. The service was restored after each.
2. **A fixed number of queries.** The spec spies on TypeORM's `PostgresQueryRunner.query` for one request. An empty team and the team with 30 rows in every list both cost **8 queries**:
   - 2 for the session: TypeORM's `findOne` with a join runs a DISTINCT query, then the fetch
   - 1 for the team membership (`TeamGuard`)
   - **5 for the overview itself:** attention (one `UNION ALL` with `count(*) OVER ()`), production, its usage (`instanceUsage`), servers (a `LATERAL` join on the latest reading), and counts
   The four list and count queries run in parallel.
3. **Lint, tsc, suite:**
   - Lint: 0 warnings, 0 errors. `tsc --noEmit`: clean.
   - `vitest run` without `instance-jobs`, `backup-jobs` and `stage-builds`: **34 files, 168 tests pass** (75.8 s).
   - **Lean mode:** those three deploy specs were skipped; no engine file changed.
   - The first run on the brand-new test server had the same one failure as in T-049: `devtools.e2e-spec` "caught mail" ran before `server-bootstrap.spec` had installed Mailpit. The rerun on the bootstrapped test server passed in full.
   - `pnpm openapi` regenerated `docs/api/openapi.json`, committed. `docs/api/README.md` gained "The team overview".
   - **After the review change:** lint 0 warnings, `tsc --noEmit` clean, `overview.e2e-spec` 8 of 8 pass. As agreed, the full suite was not rerun. No DTO text changed, so `openapi.json` is unchanged.

### For T-053

- `OverviewDto` is in the OpenAPI file. Attention links are dashboard paths: builds `/teams/<id>/projects/<id>/builds/<id>`, servers `/teams/<id>/servers/<id>`.
- Recent activity stays on `GET /teams/:teamId/activity`.
