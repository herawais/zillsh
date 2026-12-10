---
id: T-071
title: The team's Overview as a dashboard
area: web
status: todo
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
