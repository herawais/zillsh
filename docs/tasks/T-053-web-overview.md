---
id: T-053
title: The team overview page
area: web
status: todo
depends_on: [T-050, T-052, T-054]
---

# T-053: The team overview page

## Goal

A team opens on an overview of what needs attention instead of jumping to Projects. M8 ends here, with the milestone's one full browser run.

## Context

- The roadmap's M8 section, "Team overview dashboard".
- T-052's Notes, and `GET /teams/{teamId}/overview` in `docs/api/openapi.json`.
- `apps/web/next.config.ts`: the redirect from `/teams/:teamId` to Projects, which this task removes.
- `apps/web/src/components/app-header.tsx`: the team's sections.
- The kit (`src/components/kit/`), the activity feed from T-044, and the web brief's page layout rules.
- `apps/web/e2e/test-user.ts`: `teamUrl`, which expects `/projects` today.

## Deliverables

1. **`/teams/:teamId` is the Overview page.** The redirect in `next.config.ts` goes. The header's sections become Overview, Projects, Servers, Activity, Settings, with Overview current on this page.
2. **The page, built only from the kit,** top to bottom:

   ```
   [Team name]                                    (no primary action)
   Needs attention (3)                                        View all →
     ● Build failed   main on acme-addons      2 min ago
     ● Disk 93 %      server hetzner-1         1 h ago
   Production (4)
     Project · Branch · Status · Memory · Last backup
   Servers (2)        2 ready
     Name · Status · CPU · Memory · Disk
   Recent activity                                            View all →
     the latest 10 entries, from the activity feed
   ```

   - Each section is a list with a heading (`ListHeading` and `DataList`).
   - "Needs attention" shows "Nothing needs attention", in green, when it is empty. Each item links to its build or server.
   - Totals above 25 show "View all" to the matching list.
   - Memory reads like the instance page's ("1.2 of 2 GB"). Last backup is relative ("3 h ago"), or "Never" in amber.
   - An empty team, with no projects and no servers, shows one empty-state card that points to New server, then New project.
3. **Live:** the page refreshes through the live provider when activity arrives, as the other pages do.
4. **Tests:**
   - Unit tests for the empty, attention and full states.
   - `teamUrl` and the specs that open a team expect the Overview page.
   - `layout.spec` includes the page.

## Acceptance criteria

1. The web lint (rule fully on), unit tests, build and `tsc` pass.
2. **The milestone's full browser suite** passes on a fresh stack, every project from `setup` to `layout`, with the setup token (T-050) in place.
3. Screenshots of the overview, at 1280 and 1920 px, empty and with data, are saved under `apps/web/test-results/overview/` and named in the Notes, for the owner.

## Out of scope

- Charts on the overview.
- Changing the header's layout beyond the new section.
- Per-user layout choices.

## Notes
