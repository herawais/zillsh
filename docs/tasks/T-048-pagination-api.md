---
id: T-048
title: Pagination and server-side search on list endpoints
area: api
status: done
depends_on: []
---

# T-048: Pagination and server-side search on list endpoints

## Goal

Every list the dashboard paginates gets `?limit`, `&offset` and `&q` and reports its total in `X-Total-Count`, so the pager can show "1–25 of 132" and search finds rows beyond the current page (owner's addition to M7).

## Context

- The plan, **Task 9**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md), with its Global Constraints.
- The design's "Pagination" rules: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md).
- Your area's brief.

## Deliverables

As the plan's Task 9 lists them.

## Acceptance criteria

1. The four e2e tests in the plan's Task 9 pass for every listed endpoint.
2. Response bodies are unchanged arrays, and `X-Total-Count` is documented in `docs/api/openapi.json`, regenerated and committed.
3. The API's lint and full test suite pass.

## Out of scope

The dashboard's pager (T-044) and its use on pages (T-045 to T-047).

## Notes

**Done.** On the final code, rebased on `main` (`9bbca3c`): lint, `tsc --noEmit` and the whole API suite except the three deploy specs pass, 31 files and 148 tests, among them the new spec's 10. The deploy specs (`instance-jobs`, `backup-jobs`, `stage-builds`) were skipped in lean mode, as the coordinator asked; T-048 doesn't touch the engine. A full run on this same code, stopped when lean mode began, had already passed `backup-jobs` (4 tests) and `instance-jobs` (1).

1. **The plan's four tests** pass in `apps/api/test/pagination.e2e-spec.ts`, each run over every paginated list (12 cases: the user's teams, projects, servers, builds, builds of a branch, backups, a project's backups, an instance's backups, activity, members, invites, a server's runs):
   - `each list returns at most limit rows from offset, and X-Total-Count is the full count`: the total equals team A's seed (known counts, or a SQL count for activity, never the API's own), `limit=2&offset=1` is rows 2–3 of the full list, an offset past the end is `[]` with the same total, the order is by name or newest first as listed below, and no `limit` gives 25 rows.
   - `q filters before counting`: searched in another letter case than the data; the total and rows equal the full list filtered by the plan's fields, also with `limit=1&offset=1`; `%` and `_` match only themselves.
   - `limit over 100 or a negative offset is 400`: also `limit=0`, `limit=ten`, `offset=1.5` and a 101-character `q`, on every list. 100 characters are fine.
   - `another team's rows never count`: team B, the stranger's, holds matching rows of every kind; neither user sees the other's lists (404), and team A's totals, searched or not, stay its own. The stranger's team never counts in the owner's `GET /teams`.
   - Also: `activity: before keeps working, and offset is ignored with it`.
   - **The coordinator's additions for T-045 and the Servers list,** one test each: `projects filter by Odoo version and server before counting`, `servers filter by status before counting`, `builds filter by their run's status before counting`, `backups filter by status before counting` (each also with `q`, a page window, another team's matching rows, and invalid values giving 400), and `each project in the list carries its branch count` (the list, a searched page and the project itself).
2. **Bodies are unchanged arrays**, and `X-Total-Count` is a documented response header (integer) on all nine routes in `docs/api/openapi.json`, regenerated, with the new filters as enum or UUID query parameters and `branchCount` as a required field of `ProjectSummaryDto`. `docs/api/README.md` gains a "Paginated lists" section, and `docs/api/events.md` the activity list's `q`, `offset` and new default.
3. **Lint and suite:**
   - `dc run --rm dev pnpm --filter @zill/api lint`: 0 warnings, 0 errors
   - `tsc --noEmit -p tsconfig.json`: clean
   - `vitest run`, excluding the three deploy specs: 31 files, 148 tests passed in 101 s, with `testserver` and `s3` up
   - Earlier runs, for the record:
     - one was voided when Docker restarted
     - in another, the new servers-status test failed because it ran against the servers code cached before the change; it passes on the final code
     - `devtools.e2e-spec.ts` needs a test server some earlier run has bootstrapped (Mailpit). On a fresh `testserver`, run before any bootstrap spec, it fails for that reason alone.

**For the web authors (T-044 to T-047): the exact contract.**

- **Query:** `?limit=25&offset=50&q=shop`
  - `limit`: an integer from 1 to 100, 25 when left out
  - `offset`: an integer, 0 or more, 0 when left out
  - `q`: at most 100 characters; matches anywhere in the fields below, ignoring case; `%` and `_` are plain characters. An empty `q=` is no search.
- **Header:** `X-Total-Count: 132`, the rows matching every filter and `q`, ignoring `limit` and `offset`, always inside the team. Read it with `Number(response.headers.get("X-Total-Count"))`, as T-044's `totalOf(response)` does. The dashboard's `/api` forwarding passes it through; same origin, so no CORS exposure is needed.
- **Body:** the same JSON array as before.
- **400:** a `limit` outside 1–100 or not an integer, a negative or fractional `offset`, a longer `q`, a filter value outside those below, or any query parameter a route doesn't list (the global validation pipe already forbids unknown fields; these routes now have a query DTO). So never forward the page's own `?page=` to the API.
- **Endpoints:**

  | Route | Filters | `q` searches | Order |
  |---|---|---|---|
  | `GET /teams` (your teams) | | name | name |
  | `GET /teams/:teamId/projects` | `odooVersion`, `serverId` | name, repository (`gitUrl`) | name |
  | `GET /teams/:teamId/servers` | `status` | name, host | name |
  | `GET /teams/:teamId/servers/:serverId/runs` | | playbook | newest first |
  | `GET /teams/:teamId/projects/:projectId/builds` | `branch`, `status` | branch, commit, commit message | newest first |
  | `GET /teams/:teamId/backups` | `instanceId`, `projectId`, `status` | source host name (`hostname`) | newest first |
  | `GET /teams/:teamId/activity` | `projectId`, `instanceId`, `before` | message | newest first |
  | `GET /teams/:teamId/members` | | name, email | name |
  | `GET /teams/:teamId/invites` (pending) | | role | newest first |

- **Filters** (the coordinator's additions, so filters page on the server too). Each value is checked, else 400, and applies before counting, so `X-Total-Count` is the filtered total, still inside the team:
  - projects: `odooVersion` is one of `16.0`, `17.0`, `18.0`, `19.0`; `serverId` is a UUID (another team's server simply matches nothing)
  - servers: `status` is one of `new`, `bootstrapping`, `ready`, `unreachable`, `failed` (the same values as `ServerSummaryDto.status`), for the Servers list's Status filter
  - builds: `status` is the build's run status, one of `queued`, `running`, `success`, `failed` (the same values as `BuildDto.status`)
  - backups: `status` is one of `queued`, `running`, `success`, `failed`; `projectId` is a UUID; `instanceId` an instance id
  - Filters combine with each other, with `q` and with paging, for example `?odooVersion=17.0&serverId=<uuid>&q=shop&limit=25&offset=0`.
- **`branchCount`** (a number) is on every project in `GET /teams/:teamId/projects`: how many branches the project has built (its branch rows). The project itself (`GET`, `PATCH`) carries it too, equal to `branches.length`; a new project has 0. The Projects list needs no per-project detail call anymore.
- **openapi-fetch:** `client.GET("/teams/{teamId}/projects", { params: { path: { teamId }, query: { limit, offset, q } } })`, then the header from `response`. Regenerate the client from `docs/api/openapi.json` once this is on `main`.

**Choices made here:**

- **25 everywhere when `limit` is left out,** as the Global Constraints say, so the old defaults and caps are gone: activity was 50, builds at most 100, backups at most 200, the others unlimited. **A caller that needs every row passes `limit=100` or pages.** On `main` today, the New project page and the Projects list fetch `GET /teams/:teamId/servers` with no limit, and the Projects list fetches `GET /teams/:teamId/projects` with no limit, plus each project's detail for its branches. So a team with more than 25 servers or projects sees only the first 25 there until T-045 adds the pager, passes `limit=100` to the server picker, and reads `branchCount` instead of the details. The team Activity page on `main` already passes `limit=100`.
- **`GET /teams` is paginated too** (q on name, by name), though Task 9's list leaves it out: T-047 paginates the teams list. The header's team switcher reads `/auth/me`, which still returns every team.
- **`GET /teams/:teamId/backups` also takes `projectId`** (a UUID; the backup's project), for the project record's Backups tab (T-045); without it that tab could not page on the server. `instanceId` is now checked as an instance id (8 lowercase letters or digits), as in activity: a malformed one is 400 instead of an empty list.
- **Activity with `before`:** `offset` is ignored, and `X-Total-Count` counts the matching rows older than `before`, so a "load more" feed knows more remain while the total exceeds what it loaded. Without `before`, it is the plain full count.
- **Members are ordered by name** (they were by join date), as the plan says, then by email.
- **Every order has a tiebreak** (the id; the email for members), so consecutive pages never repeat or skip a row.
- **The header in OpenAPI** is a response header on the 200 response (`ApiPage` in `src/common/pagination.ts`). The plan mentions `@ApiHeader`, but that decorator documents request headers.
- **The service methods** (`list`, `listBuilds`, `listRuns`, `members`, `pendingInvites`, `teamsOf`, `ActivityService.list`) now return `{ rows, total }`; only their controllers call them, and the engine calls none of them.
