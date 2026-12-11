---
id: T-078
title: A top bar with search, the bell and the profile menu
area: web
status: done
depends_on: [T-077]
---

# T-078: A top bar with search, the bell and the profile menu

## Goal

A 44px top bar beside the sidebar holds the search in the middle and, at the right, Live, the bell and the profile menu, as the old header did. Each page keeps its page bar under it. The owner asked for it after using T-076's dashboard. M15 ends here.

## Context

- The M15 spec's "Amendment, 2026-12-11: a top bar", in [`docs/superpowers/specs/2026-12-11-compact-dashboard-design.md`](../superpowers/specs/2026-12-11-compact-dashboard-design.md). Build it exactly as written.
- [Decision 0007](../decisions/0007-compact-dashboard.md), point 6.
- T-076's and T-077's Notes:
  - the shell in `components/kit/shell.tsx`
  - the sidebar in `components/app-sidebar.tsx`
  - the page bar
  - the command menu, which the search field opens
- `e2e/layout.spec.ts`, `e2e/shell.spec.ts`, `e2e/command-menu.spec.ts` and `e2e/pages.ts`.

## Deliverables

1. **The top bar:**
   - the search field centered, opening the command menu, and an icon button below 768px
   - at the right: Live, the bell and the profile avatar with today's user menu
   - below 1024px, the menu button at its start
2. **The sidebar** without its search field, Live, bell or user menu. Its foot keeps Settings and the collapse button.
3. **The page bar** under the top bar, both sticky. It loses its menu button.
4. **`apps/web/AGENTS.md`:** Page layout and the map updated.
5. **Browser tests:** `layout.spec.ts` checks the amendment's rules. The specs that find the bell, the user menu or the search in the sidebar are updated.

## Acceptance criteria

1. **Unit tests** for the top bar, and for the sidebar without what moved.
2. Lint, `tsc`, the unit tests and the build pass.
3. **On a fresh stack:** `layout.spec.ts`, `shell.spec.ts`, `command-menu.spec.ts` and `live.spec.ts` pass, with `setup` and the projects they depend on. Then fix what fails and rerun only that. No full suite: T-076's run was the milestone's.
4. **The screenshots taken again,** light and dark at 1440 and the Instances list at 768, saved under `apps/web/test-results/T-078/`. The coordinator reviews them.

## Out of scope

- Any API change, and any change to the page bar's content or the command menu.

## Notes

### What I built

- **The top bar** (`components/top-bar.tsx`), in the content area beside the full-height sidebar: 44px, sticky, Paper with a Line under it, no shadow. It is the page's banner, named "Top bar".
  - **At its start,** below 1024px only, the menu button that opens the sidebar as a sheet (`SidebarMenuButton`, moved from the page bar). Its icon sits on the content's left line, over the crumb.
  - **In the middle,** the search field, "Search or jump to…" with its ⌘K hint: 28px tall, up to 480px wide, centered in the content area, opening the command menu. Below 768px it is a 28px search icon button, still centered. It is disabled until hydrated, like the other triggers.
  - **At its end,** 24px in like every band: Live, the bell with its unread count, then the user's avatar, on one 28px line. The avatar is the 28px round button itself, with the user's initial, named by their name, and opens today's user menu. The bell's popover and the user menu now open below, aligned to the end. Outside a team only the avatar shows.
- **The sidebar** (`app-sidebar.tsx`) lost its search field and its foot row's Live, bell and user menu. Its team switcher row has a Line under it that meets the top bar's, so the two read as one line across the window. Its foot is Settings, then the collapse button, whose icon lines up with the sections' icons.
- **The page bar** sticks just under the top bar (`top-11`) and lost its menu button.
- **The shell:** `--inset` moved from `main` to the content area (`ShellContent`), which the top bar and the page's bands share.
- **Three sheet bugs from T-076,** found by the new keyboard check and invisible in jsdom (`kit/shell.tsx`, `app-sidebar.tsx`):
  - A sheet opened while the page still streams closed at once. The shell learns the path from a boundary that can resolve after hydration, and it read that first path as a navigation. Now only a change of a path it already knew closes the sheet.
  - Opening, the sheet transitioned `visibility`, which stays `hidden` for a transition's first frame, so the team switcher refused focus. Opening now transitions only `translate`; closing still slides out visibly.
  - Closing, the menu button took focus back while the page was still `inert`. The close is now committed first (`flushSync`), then focus returns. This also makes ⌘K with the sheet open return focus to the menu button, as T-077 meant.
- **The Next.js development badge is hidden** (`devIndicators: false` in `next.config.ts`), as the owner asked on 2026-12-11. Compile and runtime errors still show theirs. The screenshots no longer hide it by hand. `shell.spec.ts` now clicks the collapse button, which the badge covered, and still expands with `[`.
- **`apps/web/AGENTS.md`:** the shell (sidebar and top bar), Bands (where `--inset` is set), the page bar, the map, the command menu's opener and the screenshots project.
- **Browser tests:**
  - `layout.spec.ts` checks the amendment's rules on every page at 1280, 1440 and 1920:
    - the top bar beside the sidebar, at the top of the content and spanning it
    - the sidebar's switcher row ending on the top bar's Line
    - the search centered, at most 480px wide, 28px tall, and the widest thing in the bar
    - Live, the bell and the avatar on one 28px line, the avatar 24px from the window's edge and over the page bar's last action
    - the page bar directly under the top bar
    - scrolled, both bars staying put
    - at 768, the menu button in the top bar (none in the page bar), its icon at the bar's start over the crumb
  - `shell.spec.ts`, `command-menu.spec.ts` and `live.spec.ts` find the search, Live, the bell and the user menu in the top bar, and the sidebar as `complementary`. `shell.spec.ts` also opens and closes the sheet from the keyboard at 768.
  - `screenshots.spec.ts` adds the bell and the user menu open, and the Instances list at 390.

### Criteria

`dc` is `docker compose -p t-078 -f compose.dev.yml`, run from the worktree. Times are local (UTC+3), on 2026-12-11. While I built, only lint, `tsc` and the unit files I touched ran.

1. **Unit tests: pass.**
   - New, `top-bar.test.tsx` (5):
     - the band and its place: the page's one banner, before `main`, not around the sidebar; the content area's inset; the page bar under it without a menu button
     - the search: its words and hint, the three columns, the icon below 768px, opening the menu
     - its end, with the real bell and user menu: Live, the bell with "2", the round 28px avatar last, its menu
     - outside a team, the avatar alone
     - the menu button first in its tab order, opening the sheet
   - `app-sidebar.test.tsx` (8): the sidebar without the search, Live, bell and user menu; the switcher row's Line; the foot. Plus the sheet from the top bar's button, with the page not inert when focus returns, and the sheet opened before the path is known (the path suspends in the test).
   - `kit/page-bar.test.tsx`: `sticky top-11`.
2. **Lint, `tsc`, unit tests and build: pass.** `dc run --rm --no-deps dev sh -c 'cd apps/web && pnpm lint; pnpm exec tsc --noEmit; pnpm test; pnpm build'`, each with its exit code, last on the final code, 19:04:16 to 19:05:04: ESLint clean, `tsc` clean, **71 files, 329 tests passed**, `next build` passed. The same passed at 18:19:50 to 18:20:40 (328 tests) before the browser run, and lint, `tsc` and the build at 18:31:50 to 18:32:05 after the badge change.
3. **The browser checks: all 52 tests passed, though not in one run:**
   - **Fresh stack:** `dc down -v`, `dc up -d --wait postgres redis testserver s3`, `dc up -d api web`, then the health wait, 18:23:34 to 18:23:45.
   - **The run:** `dc run --rm e2e npx playwright test --project layout --project command-menu`, which runs `setup` and every project they depend on, 18:23:48 to 18:28:11. Result: **16 passed, 1 failed, 35 did not run.** Playwright skips a project's dependents when one of its tests fails.
     - `live.spec.ts`: 4 of 4 passed.
     - `shell.spec.ts`: 2 of 3 passed. My new keyboard test failed, and the sheet bugs above are why.
   - **Reruns of only that test,** `dc run --rm e2e npx playwright test e2e/shell.spec.ts:63 --project chromium --no-deps`:
     - 18:28:25 to 18:28:58, with the path fix: the sheet stayed open, but focus did not enter it. Failed.
     - 18:29:55 to 18:30:29, with the visibility fix: focus did not come back on Escape. Failed.
     - 18:31:17 to 18:31:20, with the `flushSync` fix: **passed.**
   - **The whole `shell.spec.ts` once more** after the badge change made it click the collapse button, 18:32:16 to 18:32:24: **3 passed.**
   - **The 35 that did not run,** project by project with `--no-deps`, in dependency order, on the same stack and the final code:
     - `instances`, 18:32:32 to 18:43:33: **6 passed.** The Odoo clone worked the first time.
     - `command-menu`, to 18:43:40: **1 passed.**
     - `monitor`, to 18:50:20: **3 passed.**
     - `devtools`, to 18:50:39: **3 passed.**
     - `instance`, to 18:50:58: **5 passed.**
     - `production`, to 18:57:53: **6 passed.**
     - `backups`, to 18:58:15: **2 passed.**
     - `settings`, to 19:02:09: **6 passed.**
     - `layout` (`layout.spec.ts` and `overview.spec.ts`), to 19:02:55: **3 passed,** the first time.
   - **The other `chromium` specs** (auth, servers, teams, live) ran before the sheet's two focus fixes and the badge change. None of them uses the sheet. I saved the path fix in `kit/shell.tsx` at about 18:26, while that run was still going, so `next dev` hot-reloaded it under the last of them (`servers.spec.ts` and `teams.spec.ts`), which passed.
   - **Before that run, a throwaway preview,** never committed: a spec that measured and photographed the shell at 1440, 768 and 390. It found the search 11px off center at 768 (fixed in bae5f52, before the run). That stack was torn down with `down -v` before the run.
4. **Screenshots: taken** with `dc run --rm -e ZILL_E2E_SCREENSHOTS=T-078 e2e npx playwright test --project screenshots --no-deps`, on the run's data, 19:03:08 to 19:03:58: **passed**. 80 files in `apps/web/test-results/T-078/`, git-ignored:
   - `<page>-1440-light.png` and `<page>-1440-dark.png` for the 33 pages `layout.spec.ts` walks, as in T-076's and T-077's sets
   - `command-menu-1440-*`, `command-menu-search-1440-*` and `keyboard-shortcuts-1440-*`
   - `instances-as-a-list-768-*`
   - new: `notifications-open-1440-*` and `user-menu-open-1440-*` (on the Overview), and `instances-as-a-list-390-*`, where the search is an icon

   Playwright empties `test-results/` when it starts, so any later run in this worktree deletes them.

### Small decisions to review

- **The top bar is the page's banner; the sidebar became an `<aside>`** named "Sidebar" (complementary), so the page keeps one banner. Specs find it by `getByRole("complementary", { name: "Sidebar" })`.
- **A Line under the sidebar's switcher row,** across the sidebar, so it continues the top bar's and the two read as one line. The amendment asks for that, though it lists no change to the sidebar beyond what moves.
- **The search is centered by three grid columns with equal sides.** From 768px each side keeps at least 120px, the width of Live, the bell and the avatar, so at 768 the search narrows to 456px instead of moving off center. "Reconnecting" is wider, and while it shows, the search may sit a little left of center at 768.
- **Below 768px the search icon stays in the middle,** where the field was, rather than moving next to the bell.
- **The search field is Rail-filled with a Line edge** on the Paper top bar (it was Paper on the Rail sidebar). Its ⌘K hint is on Paper. It has the title "Search or jump to… (⌘K)", useful as the icon's tooltip.
- **The avatar is the 28px button itself,** not a 24px circle inside a 28px button, so it ends exactly 24px from the edge, over the page bar's last action. Hover and an open menu show a 2px ring in the field-edge color; keyboard focus the focus ring.
- **The bell's popover and the user menu open below, aligned to their end** (they opened above, from the sidebar's foot).
- **Live keeps its word** at every width; the top bar has room down to phone widths.
- **The collapse button** is alone in a foot row under Settings, hidden below 1024px as before.
- **The bars' z-index:** both are `z-20`; they never overlap, and the sheet's backdrop (`z-30`) covers both.
- **`--inset` is set on the content area,** not on `main`, so the top bar and the bands share one value.
- **The screenshots no longer hide Next.js's overlay.** With the badge off, a badge that still shows is a compile or runtime error, worth seeing.

### Follow-ups

- **A team's base domain can't be cleared** once set (T-076's follow-up), so `instances.spec.ts` can't rerun on a stack where it already ran.
- **The sidebar's counts** still take four list calls (T-076's follow-up).
- **jsdom doesn't enforce `inert` or CSS transitions,** so the sheet's focus bugs passed T-076's unit tests. Sheet behavior is now checked in the browser by `shell.spec.ts`'s keyboard test; keep browser coverage for focus moves like these.
