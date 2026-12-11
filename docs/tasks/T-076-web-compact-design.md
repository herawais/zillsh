---
id: T-076
title: A compact dashboard with a left sidebar
area: web
status: done
depends_on: [T-075]
---

# T-076: A compact dashboard with a left sidebar

## Goal

The dashboard is compact and calm, like Linear:
- a left sidebar instead of the top header, and a slim page bar on every page
- 13px text, 36px rows and 28px buttons
- hairline lists instead of boxed cards
- a glyph and a word for every status
- Instances opening as a list

Every page keeps its content and behavior. M15's full browser suite runs here.

## Context

- [Decision 0007](../decisions/0007-compact-dashboard.md) and the M15 spec, [`docs/superpowers/specs/2026-12-11-compact-dashboard-design.md`](../superpowers/specs/2026-12-11-compact-dashboard-design.md).
  - Build it exactly as written, except "⌘K and shortcuts", which is T-077's.
  - The spec's search field in the sidebar is built here, but opens nothing until T-077.
- `apps/web/AGENTS.md`, especially Page layout and the kit's rules.
- `apps/web/src/app/globals.css`: the theme tokens.
- `apps/web/src/components/ui/`: shadcn/ui on Base UI.
- `apps/web/src/components/kit/`: every page composes it, so most of the change happens here.
- `apps/web/src/components/app-header.tsx` and the layouts under `apps/web/src/app/(app)/`.
- `apps/web/src/components/kit/status-pill.tsx`: every status word and its color.
- `apps/web/e2e/layout.spec.ts` and `e2e/helpers.ts`.
  - Helpers and specs find the sections by the `Main` navigation's link names. Keep the landmark and the names, or update every caller.
  - `instance.spec.ts` and `instances.spec.ts` depend on the Instances view.
- [Decision 0004](../decisions/0004-instances-first.md), points 13 and 14, which 0007 amends.

## Deliverables

1. **Tokens:** the spec's colors in both themes, the type scale, spacing, corners and shadows, set in `globals.css`. The shadcn components sized to match: buttons, inputs, selects, menus, dialogs, tabs, tooltips, toasts.
2. **Status:** `StatusPill` shows the glyph and the word. `StatusGlyph` shows the glyph alone, with the word as its name and tooltip. The turning arc stands still under reduced motion.
3. **The shell:**
   - **The sidebar:**
     - the team switcher with the Zillsh mark, search, and the sections with their counts
     - Settings, the Live indicator, the bell and the user menu
     - collapsing to 48px, kept in a cookie, with `[` and a button
     - below 1024px, hidden and opened as a sheet
   - **The same shell outside a team.**
   - **`/login`, `/setup` and `/invite/…`** restyled with the tokens.
4. **The page bar and record header** replace `PageHeader`:
   - one page bar per page, with the breadcrumb and the actions
   - the record header for instances and servers, with its properties line and tabs
   - a short intro on form pages
   - Team settings' tabs under the bar
5. **The kit:** as the spec describes it.
   - edge-to-edge `DataList` and `ListToolbar`
   - `CardGrid` cards with a border and no shadow
   - `FormSection` without its panel
   - a sticky `FormFooter` bar
   - the `DangerZone`, still in its box
   - the Overview's stat strip, its panels, and its two lists
   - dialogs, menus, pills and tags
6. **Every page swept:**
   - nothing laid out by hand where the kit has a part
   - list pages without their description lines
   - Instances as a list by default: `?view=cards` for cards, with the last choice kept in a cookie
7. **`apps/web/AGENTS.md`:** Page layout and the map rewritten to match.
8. **Browser tests:**
   - `layout.spec.ts` checks the spec's rules
   - the specs that depend on the Instances view or the header updated

## Acceptance criteria

1. **Unit tests** for what changed in the kit and for the new parts:
   - the sidebar, with its collapse and its counts
   - the page bar and the record header
   - `StatusGlyph`, and `StatusPill` for every word in `status-pill.tsx`
   - the stat strip
   - the Instances view default and its cookie
2. Lint, `tsc`, the unit tests and the build pass.
3. **Milestone end: the full browser suite, once, on a fresh stack.** Fix what fails and rerun only that, then the tests that didn't run. Put the times in the Notes.
4. **Screenshots,** taken while the suite's stack still has its data, saved under `test-results/T-076/`:
   - every page `layout.spec.ts` walks, in light and dark at 1440×900
   - the Instances list at 768px
   - a script or spec that takes them, so T-077 and later tasks can take them again

   List them in the Notes. The coordinator reviews them before merging.

## Out of scope

- ⌘K, the shortcuts other than `[` and `/`, and the shortcut dialog: T-077.
- Any API change, new feature or new data. If one seems needed, describe it in Notes and stop.
- A new typeface, and any change to the status or chart colors.

## Notes

### What I built

- **Tokens** (`app/globals.css`): the spec's Paper, Rail, Ink, Line, Hover and indigo in both themes, the type scale (`text-tag`, `text-emphasis`, `text-title`, `text-stat`, `text-mono`), corners and shadows. `components/ui/` resized: 28px buttons, 32px inputs and selects, 28px menu items, 8px dialogs with 16px padding, 28px tabs, compact toasts. `lib/utils.ts` configures `cn` with the type scale.
- **Status** (`kit/status-pill.tsx`): `StatusPill` is a glyph and a word with no pill around it; `StatusGlyph` is the glyph alone, `role="img"` with the word as its name and tooltip. Seven drawings on today's colors: a filled dot, a ring with a turning arc, a dotted ring, a ring with a cross, a ring with "!", a triangle with "!", and a hollow ring; the arc stands still under reduced motion.
- **The shell** (`kit/shell.tsx`, `components/app-sidebar.tsx`, `lib/sidebar.ts`): a 224px sidebar with the team switcher and the Zillsh mark, search, Overview, Instances and Servers with their counts, Activity, then Settings, Live, the bell, the user menu and the collapse button. It collapses to 48px with `[` or the button, kept in the `zill_sidebar` cookie, and below 1024px it is hidden and opens as a sheet from "Open navigation". Outside a team it has the switcher and no sections. `/login`, `/setup`, `/invite/…` and not-found use the tokens. `app-header.tsx` is gone.
- **The page bar and record header** (`kit/page-bar.tsx`, `kit/record-header.tsx`) replace `PageHeader` (deleted): one 44px bar per page with the crumbs and the actions; instances and servers have a record header with the name, status, tags, properties line and tabs. Form pages have a `PageIntro`; Team settings' tabs sit under the bar.
- **The kit:** edge-to-edge `DataList` and `ListToolbar` (bands use `--inset`), bordered `CardGrid` cards, `FormSection` without its panel, a sticky 44px `FormFooter`, the `DangerZone` in its box, the Overview's `StatStrip` (was `StatTile`), panels and its two 36px-row lists.
- **Every page swept** onto the kit. Instances opens as a list; `?view=cards` shows cards, and the last choice is kept in the `zill_instances_view` cookie (`lib/instances-view.ts`, `instances-view-switch.tsx`).
- **`apps/web/AGENTS.md`:** the Statuses convention, Page layout and the map rewritten.
- **Browser tests:** `layout.spec.ts` rewritten for the spec's rules (one page bar, one h1, positions at 1280, 1440 and 1920, 768 without overflow), its pages moved into `e2e/pages.ts`; a new `screenshots` project (`e2e/screenshots.spec.ts`); the specs that used the header or the cards view updated to the sidebar, the page bar and the list rows.

### Criteria

`dc` is `docker compose -p t-076 -f compose.dev.yml`, run from the worktree. Times are local (UTC+3), on 2026-12-11. While I built, only lint, `tsc` and the unit files I touched ran.

1. **Unit tests: pass.** New: `app-sidebar.test.tsx` (7: sections, counts and the current one; a failed or unreachable server's glyph; reload on live events; outside a team; collapse with the button and with `[`, kept in the cookie; `[` ignored in a field; starting collapsed from the cookie; the sheet), `kit/page-bar.test.tsx` (4), `kit/record-header.test.tsx` (2), `lib/instances-view.test.ts` (4: the default and the cookie), `instances-view-switch.test.tsx` (4), `lib/utils.test.ts`. `status-pill.test.tsx` covers every word in `knownStatusWords` (tone, glyph tone, shape, hidden glyph, no pill box), the seven drawings, the hollow fallback, the still arc, and `StatusGlyph`'s name and tooltip. `team-overview.test.tsx` covers the stat strip. Kit and page tests updated where the markup changed.
2. **Lint, `tsc`, unit tests and build: pass.** `dc run --rm dev sh -c 'cd apps/web && pnpm lint; pnpm exec tsc --noEmit; pnpm test; pnpm build'`, each with its exit code. 16:46:39 to 16:47:35. ESLint clean, `tsc` clean, **68 files, 301 tests passed**, `next build` passed.
3. **Full browser suite: all 50 tests passed, but not in one run.** The first run failed one of my specs; the rest then ran project by project on the same stack, where one network failure, a stuck rerun and a second spec of mine failing had to be dealt with.
   - **Fresh stack:** `dc down -v`, `dc up -d --wait postgres redis testserver s3`, `dc up -d api web`, then the health wait. 14:57:11 to 14:57:24.
   - **Full run:** `dc run --rm e2e npx playwright test`. 14:57:27 to 15:01:07. **15 passed, 1 failed, 35 did not run** (34 tests, and the screenshots spec, which skips without its variable).
     - `shell.spec.ts:4` failed: in development the Next.js badge sits over the collapsed sidebar's "Expand sidebar" button and took the click. The spec now expands with `[` (5fc5268). Rerun alone, 15:01:42 to 15:01:48: **passed**.
   - **The tests that did not run,** project by project with `--no-deps`:
     - `instances`, 15:01:53 to 15:28:06: **1 failed, 5 did not run.** shop's first update failed while cloning Odoo from GitHub (`RPC failed; curl 92 HTTP/2 stream 5 was not closed cleanly`), a network failure, not the dashboard. I removed the failed shop and build-server through the dashboard with a throwaway spec (15:28:42 to 15:28:53, deleted, never committed) and reran.
     - That rerun, from 15:29, got stuck: the first run had already set Ops's base domain to `zill.test`, so the spec's Save stayed disabled, and the dashboard cannot clear a base domain once set. I stopped it around 16:00 and reset the domain in this stack's own database (`update teams set base_domain = null where name = 'Ops'`).
     - `instances`, 16:00:53 to 16:11:00: **6 passed.**
     - `monitor`, 16:11:00 to 16:18:43: **3 passed.**
     - `devtools`, 16:18:43 to 16:19:04: **3 passed.**
     - `instance`, 16:19:04 to 16:19:22: **5 passed.**
     - `production`, 16:19:22 to 16:29:05: **4 passed, 1 failed, 1 did not run.** My spec at `production.spec.ts:155` looked for the row link "shop", but a production instance's link reads "shop Production" now that the tag sits in the name cell. Fixed there and in `backups.spec.ts` (53acb7c). Reran `:155` with `:48`, whose copy it needs, 16:29:35 to 16:35:54: **2 passed**; then `:183`, which had not run, 16:36:04 to 16:36:09: **passed**.
     - `backups`, 16:36:09 to 16:36:36: **2 passed.**
     - `settings`, 16:36:36 to 16:40:51: **6 passed.**
     - `layout` (`layout.spec.ts` and `overview.spec.ts`), 16:40:51 to 16:41:44: **3 passed.**
   - **After the suite,** the screenshots showed activity rows wrapping to two or three lines, where the spec asks for 36px rows. I cut them to one line (65614ff) and reran the `layout` project, which covers both lists: 16:44:44 to 16:45:34, **3 passed**.
4. **Screenshots: taken** with `dc run --rm -e ZILL_E2E_SCREENSHOTS=T-076 e2e npx playwright test --project screenshots --no-deps`, on the suite's data, after 65614ff: 16:45:34 to 16:46:23. 68 files in `apps/web/test-results/T-076/`:
   - `<page>-1440-light.png` and `<page>-1440-dark.png` for each of the 33 pages `layout.spec.ts` walks: a-server, activity, activity-none-yet, add-server, instance-an-update, instance-backups, instance-logs, instance-metrics, instance-off-production-mail, instance-overview, instance-repositories, instance-settings, instance-settings-a-version-compared-with-the-current-file, instance-settings-odoo-conf-s-history, instance-settings-odoo-conf-with-unsaved-changes, instance-shell, instance-updates, instances-as-a-list, instances-as-cards, instances-none-yet, new-instance, new-instance-no-server-yet, new-team, overview, overview-empty-team, servers, servers-none-yet, team-settings-backup-storage, team-settings-general, team-settings-members, team-settings-notifications, team-settings-notifications-with-a-destination, teams
   - `instances-as-a-list-768-light.png` and `instances-as-a-list-768-dark.png`

   Playwright empties `test-results/` when it starts, so any later run in this worktree deletes them.

### Small decisions to review

- **Status colors:** the word takes today's pill text color, the glyph today's dot color, so nothing changes hue.
- **StatusGlyph's tooltip** is the native `title`, with the word as its accessible name (`role="img"`), not a Base UI tooltip, so it works in any list cell without a provider.
- **The sidebar is a `<header>` named "Sidebar"**, so the page keeps one banner landmark, as the top header was.
- **The team switcher outside a team** reads "Zillsh"; its accessible name is "Zillsh, choose a team".
- **The search field** is a button that does nothing until T-077 builds the command menu. It is enabled, so T-077 only wires `openSearch`.
- **Sidebar counts** come from the list endpoints' `X-Total-Count` with `limit=1`: Instances, Servers, and Servers filtered by `failed` and by `unreachable` (four light calls). They reload, debounced 300ms, on the stream's instance and server events and after a reconnect. A failed server shows the Failed glyph before an unreachable one.
- **Collapsed, the sidebar hides its counts and glyph**; the words stay for screen readers and show as tooltips.
- **The collapse button** sits in the sidebar's foot row, after the user menu, and only from 1024px. The sheet has no close button: Escape, the backdrop and any navigation close it, and focus goes back to the menu button.
- **The Overview's crumb is "Overview",** since the team's name is in the sidebar.
- **A server's page has a record header without tabs.** Its properties: "This server (where Zillsh runs)" and the user for the machine Zillsh runs on; otherwise `user@host:port` in mono. An instance's: its address (a link), its server (a link) and "Odoo 17.0".
- **Cards and lists join values with ", "** where they used " · ": "3 h ago, s3.example.com", "main, updated 2 d ago", "in 7 days, none failed".
- **Selects next to 28px buttons are 28px too** (the invite role and the members' role), so a row of controls lines up.
- **The Mail tab keeps the ui `Table`**, made a band like a list (edge to edge, its first and last cells inset), since it is not a `DataList`.
- **Logs, the shell and an update's log fill the height** under the tabs with `flex-1` and a 320px floor.
- **`main` has no bottom padding**: the last band's Line or the sticky footer ends the page.
- **A read-only form shows its note in a `FormNote` band** where the footer would be.
- **A `ListHeading` followed by a toolbar** draws the Line between them; a secondary list always draws its top Line.
- **The instance and server metrics are a `Panel`** with the range switch and "Show as a table" in its header; the Overview's activity feed has its "View all" in its panel header.
- **Screenshots are viewport shots** at 1440×900 (what a user sees first), not full pages; the sticky sidebar does not extend into a full-page shot. The Next.js dev badge is hidden in them.
- **`cn` is configured** in `lib/utils.ts` with the type scale's own sizes, and `components/ui/` imports it from there instead of from the `cn` package: without it, `cn("text-tag", "text-status-good-text")` dropped the size.
- **Activity and Needs attention rows** are one line: a long message ends in an ellipsis with its full text as its title, and the row's dot keeps its status. The instance's Activity column starts at 384px instead of 320px, so less is cut.
- **The Instances view switch** refreshes when the URL would not change (cards from the cookie, at `/instances`, then List), since replacing the same URL does nothing.

### Follow-ups

- **The Next.js dev badge** covers the sidebar's foot row in development. `devIndicators` in `next.config.ts` could move or hide it; the owner's call.
- **A team's base domain cannot be cleared** once set (existing behavior), so `instances.spec.ts` cannot rerun on a stack where it already ran. Either the form allows clearing it or the spec accepts a domain already set.
- **Odoo's clone from GitHub** fails now and then on the network, and the update then fails without a retry. An engine or ansible task could retry the clone.
- **T-077** wires `openSearch` in `kit/shell.tsx` to the command menu; the search field and its ⌘K hint are already in the sidebar.
- **The sidebar's counts** take four list calls with `limit=1`. One counts endpoint in the api would make it one call.
