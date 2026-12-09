---
id: T-052
title: Team overview data
area: api
status: todo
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
