---
id: T-048
title: Pagination and server-side search on list endpoints
area: api
status: todo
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
