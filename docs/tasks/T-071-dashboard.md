---
id: T-071
title: The team's Overview as a dashboard
area: web
status: done
depends_on: [T-069, T-070]
---

# T-071: The team's Overview as a dashboard

## Goal

The team's Overview looks and works like a dashboard, not a summary:

- stat tiles
- server and update charts
- what needs attention beside recent activity
- production instances as health cards

M12 ends here, with the full API and browser suites passing.

## Context

- [Decision 0004](../decisions/0004-instances-first.md), point 14.
- The M12 spec's [Overview: the dashboard](../superpowers/specs/2026-12-10-instances-first-design.md#overview-the-dashboard-t-071). Build it exactly as written.
- `apps/api/src/modules/overview/` and its e2e spec, the metrics (`apps/api/src/engine/metrics/`, kept 7 days), alerts and backups.
- `apps/web/src/components/team-overview.tsx`, `metrics.tsx` (recharts, already a dependency), and T-069's instance card.
- The owner's screenshot of today's Overview showed "–" memory for a running instance. Find out why, and fix it.

This task edits both the api area (the overview endpoint) and the web area. The owner allows that here, as the two are one feature.

## Deliverables

1. **`GET /teams/:teamId/overview`** returns everything the spec's dashboard shows, in one call:
   - **`tiles`:** instances running, total and failed. Servers ready, total and unreachable. Production instances backed up in the last 26 hours, total, and overdue. Alerts open and raised in 24 hours. Updates in 7 days, and failed.
   - **`serverSeries`:** per server, CPU % and memory % in 15-minute buckets over the last 24 hours.
   - **`updatesPerDay`:** 14 days, succeeded and failed.
   - **`attention`:** failed updates and instances, unreachable servers, open alerts and overdue backups. Each item has kind, details, link and since.
   - **`activity`:** the last 10 events.
   - **`production`:** production instances, in the card's shape.

   Bucketing happens in SQL, not in Node. The endpoint answers within 300 ms with 7 days of metrics for 10 servers and 50 instances: show it with a seeded e2e test.
2. **The page,** top to bottom as the spec orders it:
   - page header
   - five tiles, with the small line in red or amber only when bad, each linking where the spec says
   - the two chart panels
   - Needs attention (two-thirds) beside Recent activity (one-third)
   - Production instances, in T-069's card grid

   Every part has empty and loading states inside its panel. The page follows live changes, refreshing the data on relevant events, at most once every 5 seconds.
3. **The memory gap:** a running instance with readings shows its memory, here and on its card. Explain the cause in the Notes.
4. **Browser test:** the Overview shows the tiles, charts, attention and cards for the suite's own instances. `layout.spec.ts` covers it.

## Acceptance criteria

1. **Unit tests:**
   - the tiles' states
   - the charts with data, empty and one server
   - attention items
   - the API's bucketing and overdue rules
2. Lint, `tsc`, the unit tests and the build pass, for both apps.
3. **API e2e:**
   - the shape
   - team scoping
   - the seeded 300 ms check
4. **Milestone end:**
   - **the full API suite** passes, every deploy spec included
   - **the full browser suite** passes in one run, on a fresh stack

   Times for both go in the Notes.
5. **Screenshots at 1440 px,** saved and named in the Notes: the Overview with data, with nothing needing attention, and with no production instances.

## Out of scope

- New metrics or alert kinds.
- Customizable dashboards.

## Notes

### What was built

**API** (`apps/api/src/modules/overview/`):

- `GET /teams/:teamId/overview` returns the whole dashboard in one call. The old `servers` list and `counts` are gone; the tiles replace them.
  - `tiles`: instances running, total and failed; servers ready, total and unreachable; production instances backed up in the last 26 hours, total and overdue; alerts open and raised in 24 hours; updates in 7 days, and failed.
  - `serverSeries`: per server, 96 quarter-hour buckets over the last 24 hours, with CPU % and memory %. Each is null where a bucket has no reading.
  - `updatesPerDay`: 14 UTC days, today last, with succeeded and failed.
  - `attention` (at most 25, newest first) and `attentionTotal`: failed updates (an instance's latest ended update failed), failed instances, servers whose bootstrap failed, open alerts, and overdue backups. Each item has `kind`, `details`, `link`, `since`, `instanceId` and `serverId`.
  - `activity`: the last 10 events.
  - `production` (at most 25, by name) and `productionTotal`, in the instance card's shape.
- Bucketing, counting and the overdue rule run in Postgres. `date_bin` puts readings into 15-minute buckets and `avg` averages them. `generate_series` lists every bucket, so a gap stays a gap. A server with no reading in 24 hours is left out of `serverSeries`. One request makes a fixed 7 queries, whatever the team's size.
- CPU % is `load1 / cpu_count`, capped at 100. A reading without a load or a CPU count leaves CPU null: `least()` skips nulls, so a plain `least(load1 / cpu_count, 1)` gave 100 % for those.
- A backup is overdue when a production instance with a database has no backup in 26 hours. One that was never backed up counts once it is 26 hours old. Its `since` is the last backup, or its creation, plus 26 hours.

**Coordinator additions (API):**

- **Restart:** `POST /teams/:teamId/instances/:instanceId/restart` answers 202 `{ runId }`. It queues `instance.restart`, which runs the engine's `instance_configure` with the applied settings; there is no new playbook. The run is linked as `instances.restart_run_id` (migration `1796911200000-InstanceRestartRun`). It needs the same roles as Update now. It answers 409 `busy` while any run is active on the instance, and 409 `no_database` before an update has created the database. When it ends it records `instance.restarted` ("Restart of shop succeeded") or `instance.restart_failed`. Both are new activity kinds; the second makes a failure visible in the bell. Live changes follow, as for a settings run. A running restart also counts as busy for settings saves, restores and other restarts.
- **409 codes:** the settings saves' 409 bodies, and the restart's, carry `code`: `conflict` (a stale `basedOn`), `no_database`, `busy` or `removing` (`removing` is mine: the instance is being removed).
- `docs/api/openapi.json`, `docs/api/README.md`, `docs/api/events.md` and the domain model are updated, and the web client's types are regenerated.

**Web:**

- `team-overview.tsx`: the page, top to bottom, at full width:
  - the page header, with "N instances · M servers"
  - five `StatTile`s in a row
  - "Servers, last 24 hours" beside "Updates, last 14 days"
  - Needs attention (two thirds) beside Recent activity (one third)
  - Production instances, in T-069's `CardGrid` with `InstanceCard`
- The page fetches `GET overview` in the browser, so each part shows its own loading state inside its panel. It fetches again on live events, at most once every 5 seconds (a burst gives one request, 5 s after the last one). Members' changes are ignored. It also fetches every minute, because readings arrive without events.
- `overview-charts.tsx`: recharts through `ui/chart`, styled like `metrics.tsx`.
  - The servers panel has one legend and two small charts sharing it: CPU, then memory, both 0–100 % with lines of 2 px. Each has a crosshair tooltip and a table view ("Show as a table").
  - The updates panel has stacked bars: succeeded in `--chart-1`, failed in the status critical token. The top segment's corners are rounded, with a 2 px gap between segments. It has a legend, a tooltip and a table view.
- Kit: `StatTile` (label, big number, small line whose bad part alone is red or amber) and `Panel` (titled card with count, action, busy state). `ListHeading`'s count is optional.
- `globals.css`: `--chart-2` to `--chart-8`, the dataviz palette's categorical order after the existing blue, for light and dark. The validator (`validate_palette.js`) passes for light on `#ffffff` and dark on `#161922`. Four light slots are below 3:1 contrast (a WARN); the table view covers it.
- Restart in the instance's "⋯" menu, and `settings-file.tsx` reading the 409's `code`.
- `e2e/overview.spec.ts`, in the `layout` project, after every project that makes data.

### The memory gap: cause and fix

**Cause:** `StaleRuns` (at API start) marked the server of every interrupted run `failed`, whatever the run was. `MetricsCollector` reads only `ready` and `unreachable` servers. So when the API restarted during any run on a server (an instance deploy, a backup, a settings change), that server's readings stopped for good. Every instance on it then showed "–" for memory while it was running.

I reproduced it on t-071: the API restarted while `instance_deploy` ran on web-1. web-1 turned `failed` and shop's RAM read "–". On the server itself, systemd still reported `MemoryCurrent` fine. Setting web-1 back to `ready` brought the next reading (memory_used 82 MB).

I could not look at the owner's stack (forbidden), so this is the cause I reproduced, not one read off theirs.

**Fix** (`stale-runs.ts`, commit d13599b): only an interrupted `server_bootstrap` fails its server. Other interrupted runs fail only themselves, as before.

**Not fixed:** a re-bootstrap that fails, on a server that already runs instances, still stops its readings. That is today's rule for a failed server; changing it is a behaviour decision.

### Criteria

`dc` is `docker compose -f compose.dev.yml`, compose project `t-071`, run from the worktree. Following the owner's rule, only lint, `tsc` and the unit tests of what had just changed ran while I built. The checks below ran once, after the work was committed. Times are local (UTC+3).

1. **Unit tests: pass.**
   - API: `overview.service.spec.ts` (6), on real rows: averaging into 96 quarter-hour buckets, the 100 % cap, nulls, the first bucket's edge, rounding, a server without readings left out, other teams left out, UTC days with today last, queued and running updates not counted, the overdue rule and its `since`, the tiles' backups, updates and alerts. Also `stale-runs.spec.ts` (4, 1 new) and `instance-restart.spec.ts` (5).
   - Web:
     - `kit/stat-tile.test.tsx`: the tiles' states (plain, bad in red or amber, loading, link or not)
     - `kit/panel.test.tsx`
     - `overview-charts.test.tsx`: the charts with data, empty and with one server; more than 8 servers; table views
     - `team-overview.test.tsx` (7): loading states in every panel, the tiles' links and bad lines, attention items with empty and "View all", recent activity, production cards and their empty state per role, Get started, and the 5 s live throttle with fake timers
     - `instance-record.test.tsx`: the Restart menu and its confirm
     - `settings-file.test.tsx`: 409 codes
2. **Lint, `tsc`, unit tests and build: pass, for both apps.**
   - API: `pnpm lint` (oxlint, 0 warnings, 0 errors, 180 files) and `tsc --noEmit` passed.
     - Unit tests: `pnpm exec vitest run src/` with the four deploy specs excluded (`instance-jobs`, `backup-jobs`, `server-bootstrap`, `instance-configure`). 29 files, 154 tests passed. Then `nest build` passed. 18:50:45 to 18:51:25, 40 s.
     - My first try ran `vitest run src/` without the exclusions, which started the deploy specs. I stopped it after about 10 minutes, as deploy specs belong to the milestone's end, and ran the line above instead.
   - Web: `eslint .`, `tsc --noEmit`, `vitest run` (63 files, 267 tests) and `next build` all passed. The run printed 47 s.
   - After the screenshot fix (below): `eslint`, `tsc` and `team-overview.test.tsx` (7) passed again. After each browser spec edit, `eslint e2e` and `tsc` passed.
3. **API e2e: pass.** `pnpm exec vitest run test/overview.e2e-spec.ts test/instances.e2e-spec.ts test/settings-files.e2e-spec.ts`: 3 files, 47 tests passed, 18:51:34 to 18:51:46, 12 s.
   - Overview (12): the empty shape; every part filled; the attention rules; overdue backups; a failed bootstrap and the order of alerts; production cards; the last 10 activities; totals past 25 with a fixed 10 queries per request (session 2, membership 1, overview 7); team scoping (404 for another team, 401 without a session).
   - **The seeded 300 ms check:** 10 servers and 50 instances, each with 7 days of readings (over 600,000 rows), plus 5,000 activities. After `ANALYZE` and a warm-up, 5 timed requests took **11, 10, 10, 11 and 10 ms**.
   - Instances (22) includes Restart: roles, 202, the queued job and run, 409 `busy` and `no_database`. Settings files (13) checks every 409's `code`.
4. **Milestone end:**
   - **Full API suite, every deploy spec included: passes after one fix.**
     - **Run 1:** on a fresh stack (`dc down -v`, then `dc up -d --wait postgres redis testserver s3`), with `caffeinate -i dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run'`. 19:24:15 to 20:03:06, **38 min 51 s**. 48 files, 288 tests: **287 passed, 1 failed**.
       - Deploy specs: `instance-jobs.spec.ts` 25 min, `backup-jobs.spec.ts` 6 min 46 s, `server-bootstrap.spec.ts` 19 s, `ansible-runner.spec.ts` 23 s.
       - Seeded overview: 11, 11, 10, 10, 10 ms.
     - **The failure:** `src/engine/processors/instance-configure.spec.ts`, T-068's rewritten deploy spec, deferred to now, so this was its first run. It sent the `!unsafe` probe `x_probe = {{ lookup('pipe','id') }}` behind the API and expected it to reach `odoo.conf`. The playbook's check refused it instead ("zill_odoo_conf line 5: the value of x_probe must be one line of at most 1024 characters, without control characters, { or }"). The playbook contract says values may not hold `{` or `}`, so the spec was wrong, not the playbook.
     - **The fix** (commit 55a20c6): the spec expects the refusal. The run and its version fail before anything changes. The message names the line and key, never the value. Nothing ran (no `uid=` in the log). The applied text stays. Later steps no longer look for `x_probe`. I also replaced the step that set the server back to `ready` after an interrupted settings run with a check that it stays `ready`, which is this task's StaleRuns fix.
     - **Rerun 1** of that spec only: 20:05:17 to 20:26:01, 20 min 44 s. It failed on my own new assertion: `workers = 2` goes in Zillsh's place in `odoo.conf`, not under its comment. Corrected.
     - **Rerun 2:** 20:26:55 to 20:36:54, **9 min 59 s, passed**. Nothing depends on it, so nothing else was rerun.
   - **Full browser suite: passes after one fix.**
     - **Run:** on a fresh stack (`dc down -v`, `e2e/.auth/` removed, then `dc up -d --wait postgres redis testserver s3 api web`), with `caffeinate -i dc run --rm -T e2e npx playwright test`. 20:37:30 to 21:27:19, **49 min 49 s** (Playwright's 49.8 min), 50 tests on 3 workers: **49 passed, 1 failed**.
     - **The failure:** `overview.spec.ts`, "Ops: the tiles, both charts…", at its first line. A strict mode violation: `[data-page-header]` matched both the Overview's header and the teams list's, which was still in the page, hidden. The test was wrong, not the page. In the same run, its Watch test and `layout.spec.ts` (including the Overview's layout checks) passed.
     - **The fix** (commit bdc4757): the test reads the visible header and waits only for visible busy panels, as the other specs do.
     - **Rerun** of that spec only, on the same stack: `npx playwright test e2e/overview.spec.ts --project=layout --no-deps`. 21:28:04 to 21:28:10, **2 passed**. Nothing depends on it.
     - The rerun emptied `apps/web/test-results/`, as every Playwright run does. That removed the layout project's Overview screenshots from the full run and my throwaway screenshot config. My own screenshots are elsewhere (below).
5. **Screenshots at 1440 px: taken.** They are in `test-results/T-071/` at the worktree's root. That folder is git-ignored, and unlike `apps/web/test-results/`, which every Playwright run empties, nothing clears it.
   - **How:** a throwaway Playwright config (git-ignored, since emptied), on a fresh t-071 stack (`dc down -v`, then `dc up -d --wait postgres redis testserver api web`), at 18:52 to 19:30.
   - **The data:** the suite's own setup, then team Ops with two servers bootstrapped on the test server (web-1, web-2) and shop (17.0) on web-1, which became production. Then shop-staging on web-2, whose deploy failed (its deploy key was never authorized). shop was restarted for real through the menu.
   - **Seeded history:** for the charts only, I seeded by SQL into t-071 24 hours of server readings before the first real one, and 13 days of updates (not committed). Everything else is real.
   - **The files:**
     - `overview-with-data.png`: every part filled. One attention item (Update of shop-staging failed), shop's card with RAM 3.8 %, and "2 failed" in red on the Updates tile.
     - `overview-nothing-needs-attention.png`: after shop-staging was removed.
     - `overview-no-production-instances.png`: after shop was taken off production. The empty state links to New instance.
     - `instance-menu-restart.png`: shop's "⋯" menu, with Restart first.
     - `instance-restart-confirm.png`: the confirm on production.
     - `activity-restart-succeeded.png`: "Restart of shop succeeded", a few seconds after the confirm.
     - `overview-nothing-needs-attention-before-fix.png` and `overview-no-production-instances-before-fix.png`: the first takes, before the fix below.
   - **Found by the screenshots, and fixed** (commit 2543d9a): Needs attention was a short card above a blank strip, beside ten events of Recent activity. The two panels now share the row's height, and their empty states sit in the middle, as the charts' do.
   - **Found while preparing them, and fixed** (commit 74aba11): `instance.spec.ts` and `production.spec.ts` list the instance menu's items in order, and Restart is now first. Without this, the full run would have failed there.

### Small decisions (mine)

- **Restart's place:** first in the "⋯" menu, above Copy database from…, as the coordinator asked. Its label is "Restart", with no ellipsis: off production it acts at once; on production it asks first, in a confirm that says Odoo stops for a few seconds.
- **The empty team** keeps the T-069 "Get started" card (add a server, then an instance) in place of the dashboard. A dashboard of zeros and empty charts tells a new team nothing. `layout.spec.ts` and `auth.setup.ts` already expect it.
- **CPU %** on the servers chart is the 1-minute load divided by the CPU count, capped at 100 %, as the server Metrics tab reads it.
- **Days** for "Updates, last 14 days" are UTC days, as the API counts them. Labels read "Dec 14".
- **More than 8 servers:** the charts draw the first 8, in the order servers were added, with a line saying so. The table view lists them all. That follows the categorical palette's 8 hues: a 9th colour is never generated.
- **Colours:** servers take `--chart-1` to `--chart-8` in fixed order, by the server's place, so a server keeps its colour. Failed updates take the status critical token; succeeded take `--chart-1`.
- **Two small charts, not one:** CPU and memory are both %, but one chart with 2 lines per server would mix 16 lines with one legend. CPU (no x axis) sits above Memory (with the time axis), with one shared legend.
- **Tile wording:** "of 4 running · 1 failed", "of 2 ready · 1 unreachable", "of 1 production · 1 overdue", "1 raised in 24 hours", "in 7 days · none failed" (or "1 failed" in red). Only the bad part is coloured, in font weight medium.
- **The Alerts tile** links to `/activity?kind=alert`, the Activity page's alerts filter.
- **Tiles on small screens:** 5 in a row from `lg`, 3 + 2 from `sm`, 2 + 2 + 1 below `sm` (phones).
- **Needs attention** lists 25 at most, newest first. Past 25 it shows "View all", which opens Activity. Its kind pills: Update failed, Instance failed, Unreachable, Disk over 90 %, Memory over 90 %, Bootstrap failed, Backup overdue.
- **The production empty state** links to New instance only for owners and admins. Developers read who switches an instance to production.
- **Fetching in the browser:** the page fetches the overview in the browser instead of rendering it on the server. That gives each part its own loading state and lets the page refresh on its own throttle, without a full `router.refresh`.
- **More than 25 production instances:** the section shows the first 25 by name, and "View every instance" links to Instances.

### For the owner: what a user will notice that the spec does not say

1. **Needs attention is as tall as Recent activity.** With few items, it is a tall card that is mostly empty, its calm state in the middle. The first take, a short card above a blank strip, looked worse (`overview-*-before-fix.png`).
2. **An empty team** still gets the "Get started" card instead of the dashboard.
3. **The servers panel has two charts,** CPU above memory, with one legend. That is not one chart with both measures.
4. **A failed restart** records `instance.restart_failed`, which shows in the bell. The coordinator named only `instance.restarted`.
5. **The Updates tile** can read "1 failed" in red while Needs attention is empty. That happens when an instance's failed update was followed by one that succeeded: the tile counts 7 days, and attention lists only an instance's latest update.
6. **A failed re-bootstrap** of a server that runs instances still stops its readings (see the memory gap).
