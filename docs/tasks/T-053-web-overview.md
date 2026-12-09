---
id: T-053
title: The team overview page
area: web
status: done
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

### What was done

- **`/teams/:teamId` is the Overview.**
  - The redirect to Projects is gone from `next.config.ts`.
  - New page: `src/app/(app)/teams/[teamId]/page.tsx`.
  - The header's sections are now Overview, Projects, Servers, Activity and Settings. Overview is current on `/teams/:id` only, not under the team's other sections.
- **The page** is a `ListPage` (kit), with no toolbar and no primary action.
  - The breadcrumb is Teams / team name, the title is the team's name, and the meta is "1 project · 3 instances · 2 servers".
  - The content is `TeamOverview` (`src/components/team-overview.tsx`), a server component built from kit pieces:
    - **Needs attention:** a `ListHeading` with its count, over a secondary `DataList` with the columns Problem (a `StatusPill`: "Build failed", "Bootstrap failed", "Unreachable", "Disk over 90 %", "Memory over 90 %"), Details (the API's message) and Since. Each row links to its build or server. When empty it shows "Nothing needs attention", with a check icon, in `text-status-good-text`.
    - **Production:** Project, Branch, Status, Memory and Last backup.
      - Memory is "87 MB of 2 GB", as on the instance page, or "–" without a reading.
      - Last backup is relative ("5 min ago"), or "Never" in `text-status-warning-text`.
      - Rows open the instance.
    - **Servers:** Name, Status, CPU load (the 1-minute load), Memory and Disk ("5.9 GB of 11.7 GB"), "–" without a reading from the last 5 minutes.
      - The heading's description counts the statuses ("2 ready, 1 unreachable").
      - Rows open the server.
    - **Recent activity:** the live `ActivityFeed`, with its 10 latest entries and its own "View all", titled "Recent activity".
  - **"View all →"** appears on a heading only when its total is above 25:
    - Needs attention links to the team's Activity, since no page lists only what needs attention.
    - Production links to Projects, and Servers to Servers.
    - Their accessible names ("View all in the team's activity", "View every project", "View every server") avoid the words "Projects" and "Servers": specs click the header's links by those names, and Playwright matches substrings.
  - **An empty team** (no servers and no projects) gets one "Get started" card instead: 1. Add server, 2. New project, linking to their forms. A developer sees the steps without links, and "An owner or an admin of the team adds them." It is a `Card`, as `instance-overview.tsx` builds its cards, inside the feature component; the page imports no atom.
- **Live:** the page is a server component, so the live provider's `router.refresh()` renders it anew when activity arrives, as on the other pages. The feed follows the stream itself.
- **Kit additions, each with its test:**
  - `ListHeading` takes `more` (`{ href, name? }`) for "View all →" at the right of its count (`data-list.test.tsx`).
  - `StatusPill` knows the attention words: failures critical, disk and memory warning (`status-pill.test.tsx`).
  - `ActivityFeed` takes a `title`.
- **Tests:**
  - **Unit, `team-overview.test.tsx`:** the empty team with links, the developer's empty team, "Nothing needs attention" in green, the attention rows and their links, production, servers and activity with their readings ("Never" in amber), and View all past 25.
  - **Header test:** Overview comes first and is current on `/teams/t1` only.
  - **e2e:**
    - `teamUrl` is `/teams/<id>`.
    - `auth.setup` lands on the empty team's Overview (`Ops` heading, Get started).
    - `shell.spec` lists the five sections, with Overview current, and its lists or Get started. The Ops team may still be empty there, because `servers.spec` runs in parallel.
    - `teams.spec`: an invited person lands on the Overview.
    - `layout.spec` checks "Overview" (Ops, with data) and "Overview, empty team" with all its rules, and saves the screenshots.

### Evidence

All commands ran from the worktree with `dc` = `docker compose -f compose.dev.yml`.

1. **Web** (`dc run --rm dev …` in `apps/web`):
   - `pnpm lint`: exit 0, with the rule that stops pages importing `components/ui` on. The page imports only the kit, the feature component and lib.
   - `pnpm test`: 46 files, 166 tests pass.
   - `pnpm build`: compiled successfully; `/teams/[teamId]` is a partial prerender.
   - `tsc --noEmit`: exit 0.
2. **The milestone's full browser suite** on a fresh stack (`dc down -v`, then up), `npx playwright test`: **41 passed, in 25.8 min** (12:15:42 to 12:41:31 UTC). The setup token from T-050 was in place.

   | Project | Tests |
   |---|---|
   | setup | 1 |
   | chromium | 15 |
   | deploy | 3 |
   | monitor | 3 |
   | devtools | 4 |
   | instance | 4 |
   | stages | 3 |
   | backups | 2 |
   | pipeline | 5 |
   | layout | 1 |

   - The first Odoo deploy took 10.3 min and was the slowest file.
   - The run took about half M7's time, with no other stack of mine running.
   - **Before it,** a `setup` + `chromium` pre-check on a fresh stack found one spec I had missed: `teams.spec` expected an invited person to land on `…/projects`. Fixed in its own commit; the pre-check then passed 16 of 16.
3. **Screenshots** for the owner, saved by `layout.spec` at the end of the full run in `apps/web/test-results/overview/` (git-ignored; the next run replaces them):
   - `with-data-1280.png`, `with-data-1920.png`: Ops after the whole suite, with nothing needing attention, the production instance, two ready servers and recent activity
   - `empty-1280.png`, `empty-1920.png`: a new team's Get started card

### Notes for later

- The Ops team has no attention items at the end of the suite: the failed build of `monitoring.spec` is in its own team, Watch. The attention list with rows is covered by the unit tests.
- The activity feed keeps its "View all" at its bottom, as on the instance page, rather than beside the heading as the sketch draws it.
