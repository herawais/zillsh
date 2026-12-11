---
id: T-077
title: ⌘K and keyboard shortcuts
area: web
status: done
depends_on: [T-076]
---

# T-077: ⌘K and keyboard shortcuts

## Goal

From anywhere in the dashboard, ⌘K jumps to a page, an instance, a server or a team, and runs the current page's actions. A few shortcuts move between sections and create. Four fixes from the coordinator's review of T-076's screenshots ride along. M15 ends here.

## Context

- T-076's screenshots, which the review fixes come from: `test-results/T-076/` in the main checkout, git-ignored.
- [Decision 0007](../decisions/0007-compact-dashboard.md) and the M15 spec's "⌘K and shortcuts" section, [`docs/superpowers/specs/2026-12-11-compact-dashboard-design.md`](../superpowers/specs/2026-12-11-compact-dashboard-design.md). Build it exactly as written.
- T-076's sidebar search field, which opens the menu from now on, and its Notes.
- The instance and server pages' actions: `components/instance-record.tsx`, `components/update-now.tsx`, and `components/server-view.tsx`.
  - Each command runs exactly what its button runs, confirmations included.
  - Prefer sharing the button's handler over copying it.
- `lib/roles.ts`: what each role may do.
- The list endpoints' `q` parameter in `docs/api/openapi.json`.
- The web shell (`components/instance-shell.tsx`) and the code editor (`components/kit/code-editor.tsx`): Ctrl+K and single-key shortcuts give way to them.

## Deliverables

1. **The command menu:**
   - ⌘K, Ctrl+K and the sidebar's search field open it
   - groups in the spec's order: Actions, Go to, Instances, Servers, Teams
   - searching with a 150ms debounce
   - each result's status glyph
   - arrow keys, Enter and Esc
   - actions and pages filtered by role
2. **Shortcuts:**
   - `G` then `O`, `I`, `S`, `A` or `T`
   - `C` on a list
   - `?` shows them all in a dialog
   - menus and the command menu show each action's hint
   - none fire while typing in a field, the web shell or a code editor
3. **`apps/web/AGENTS.md`:** how to add a command and a shortcut.
4. **One browser spec:**
   - open ⌘K and jump to a server by name
   - go to Instances with `G` then `I`
   - from an instance's page, run an action that opens its dialog, such as Copy database from…, then cancel it

   It runs in its own project, after `instances`.
5. **Fixes from the review of T-076's screenshots:**
   - **The Overview's bottom row:** "Needs attention" and "Recent activity" take equal widths and size to their content. An empty "Needs attention" is one row, "Nothing needs attention", not a tall empty panel.
   - **Activity rows,** on the Overview and in an instance's Activity column, cut the message too early, because the actor and "5 minutes ago" take about 170px. Show only a short time on the right, such as "5 min". The actor and the full message go in the row's title.
   - **No list cell wraps.** At 768px the Instances list wraps "build-server" and "10 min ago, s3:7070" onto two lines, so rows grow past 36px. Cells stay on one line, and a wide list scrolls sideways inside itself. `layout.spec.ts` checks the row height at 768px too.
   - **The Instances list's CPU and RAM headers** sit over the numbers, and the bars have no header. Each header spans its whole meter, the bar and the number, and starts where the bar does.

## Acceptance criteria

1. **Unit tests:**
   - the menu's groups and order
   - the role filter
   - keyboard handling
   - shortcuts not firing in fields, the shell or an editor
   - the debounce
2. Lint, `tsc`, the unit tests and the build pass.
3. **The new browser spec passes,** with `setup` and the projects it depends on, on a fresh stack. T-076's run was the milestone's full suite, so no full suite here.
4. **T-076's screenshots taken again,** plus the command menu open, in light and dark. They show the four fixes.

## Out of scope

- Any API change. If one seems needed, describe it in Notes and stop.
- Commands that don't exist as buttons today.

## Notes

### What I built

- **The command menu** (`components/command-menu.tsx`, `ui/command.tsx`): cmdk 1.1.1 (pinned exactly, the only new dependency) in our Base UI dialog, 640px wide, 20% from the top, 8px corners, one soft shadow, a 100ms fade that reduced motion turns off. ⌘K, Ctrl+K and the sidebar's search field open it. Groups in the spec's order, each left out when empty: **Actions** (the shown page's), **Go to** (Overview, Instances, Servers, Activity, Settings, Members, Backup storage, Notifications, then New instance and Add server for the roles `lib/roles.ts` allows), **Instances** and **Servers** (the list endpoints' `q`, 150ms after the last key, at most 8 and 5, each with its status glyph), **Teams** (the user's other teams). 28px rows with an icon, the label, a muted detail, then the status glyph or the key hint. Arrows, Home, End, Enter and Esc; Esc returns focus where it was. The input is a combobox over a listbox and its `aria-activedescendant` names the active option.
- **A page's actions are its page bar's** (`kit/commands.tsx`): `PageBar` offers its secondary actions, primary action and "⋯" menu through `usePageActions`, so each command runs its button's own handler, confirmations included, with the same label, role checks and disabled state. An instance also offers Open shell (its Shell tab) for the roles that may open it. Pages Next.js keeps hidden run no effects, so their actions leave with them.
- **Shortcuts** (`kit/shortcuts.tsx`): `G` then O, I, S, A or T; `C` runs the shown list's create action (New instance, Add server: an `Action`'s new `shortcut`); `?` opens a "Keyboard shortcuts" dialog, also in the user menu. One capture-phase listener; the single keys never fire while typing in a field, contenteditable, the web shell, a code editor, or over an open dialog or menu. Ctrl+K gives way to the shell and editors, ⌘K never does. The command menu and menus show Tag-size hints; the bar's button gets `aria-keyshortcuts`. Record menu items got icons, which the menu shows.
- **`apps/web/AGENTS.md`:** a "Commands and shortcuts" section (how to add a command and a shortcut), the map, the `DataList` rule, the projects.
- **The four fixes:**
  - The Overview's Needs attention and Recent activity take equal halves (`lg:grid-cols-2`, `items-start`) and size to their rows; an empty one is a single 36px row, "Nothing needs attention" with a green check, or "No activity yet."
  - Activity rows (Overview and an instance's Activity column) end in a short time, "now", "5 min", "3 h", "2 d" (`shortTimeAgo` in `lib/utils.ts`). The row's title has the full message, then who and when; screen readers still hear who.
  - No cell of a `DataList` or `SortableList` wraps (`whitespace-nowrap` on their cells), so rows stay 36px and a wide list scrolls inside itself. Two lists stacked a second value under the first and now put it beside it: Notifications (a destination's URL) and an instance's Repositories (the URL, and the deployed commit's time). `layout.spec.ts` checks every visible list row is at most 37px (36 and its Line) at 1280, 1440, 1920 and 768.
  - The Instances list's CPU and RAM headers start where the bar does and span the meter: the columns are left-aligned and the compact meter no longer pushes itself right.
- **Browser tests:** `e2e/command-menu.spec.ts` in its own `command-menu` project after `instances`; the screenshots project also shoots the command menu (empty, then searching "web") and the shortcuts dialog.

### Criteria

`dc` is `docker compose -p t-077 -f compose.dev.yml`, run from the worktree. Times are local (UTC+3), on 2026-12-11. While I built, only lint, `tsc` and the unit files I touched ran.

1. **Unit tests: pass.** New: `command-menu.test.tsx` (7: the groups and their order; Go to by role, owner, admin and developer; ⌘K's keyboard flow, with the active option named by `aria-activedescendant`, the arrows, Esc returning focus, Enter on a server; the 150ms debounce, with fake timers; an action running after the menu has closed; G I, C and ? through the menu's listener; outside a team), `kit/shortcuts.test.tsx` (7: G then O, I, S, A or T; C and ?, with modifiers and held keys doing nothing; no single key while typing in a field, the web shell, a code editor, a dialog or a menu; ⌘K from anywhere and Ctrl+K except in the shell or an editor; the listener, with G then I within a second and the key's default kept when nothing acts; a letter with no action; the ? dialog's list). Added to: `instance-record.test.tsx` (what each role is offered, production or not, and that the Copy database from… command opens the same dialog as its button), `app-sidebar.test.tsx` (the search field opens the menu; from the sheet, the sheet closes first), `kit/page-bar.test.tsx` (the bar's actions offered in order, `aria-keyshortcuts`), `live/activity-feed.test.tsx`, `team-overview.test.tsx`, `kit/data-list.test.tsx`, `kit/sortable-list.test.tsx`, `instances-list.test.tsx`, `instance-repositories.test.tsx` for the fixes.
2. **Lint, `tsc`, unit tests and build: pass.** `dc run --rm dev sh -c 'cd apps/web && pnpm lint; pnpm exec tsc --noEmit; pnpm test; pnpm build'`, each with its exit code, last after the final code change: 18:05:25 to 18:06:12. ESLint clean, `tsc` clean, **70 files, 324 tests passed**, `next build` passed. (The same at 17:17:11 to 17:18:15 before the browser run, 70 files and 324 tests then too.) `pnpm exec next typegen` is needed once before `tsc` in a fresh worktree.
3. **The new browser spec: passed, first time.** On a fresh stack: `dc down -v`, `dc up -d --wait postgres redis testserver s3`, `dc up -d api web`, the health wait, 17:18:26 to 17:18:39.
   - `dc run --rm e2e npx playwright test --project command-menu --project layout`, which runs `setup` and every project they depend on (`chromium`, `instances`, then `monitor`, `devtools`, `instance`, `production`, `backups`, `settings` for `layout`): 17:18:42 to 17:59:29. **50 passed, 1 failed.** `command-menu.spec.ts` **passed** (6.3s). The Odoo clone worked the first time.
   - The failure was `layout.spec.ts`'s new row check, a real one: an instance's Repositories list had 47px rows at every width. Its cells stacked the URL under the name and the time under the commit (8f7eb36). `dc run --rm e2e npx playwright test --project layout --no-deps`, 18:00:37 to 18:01:25: **1 failed, 2 passed**; 1440 and 1920 now passed, 1280 and 768 still had 44px rows, because that list is a `SortableList`, whose cells could still wrap (16cf04f). Rerun, 18:03:19 to 18:04:04: **3 passed.**
4. **Screenshots: taken** with `dc run --rm -e ZILL_E2E_SCREENSHOTS=T-077 e2e npx playwright test --project screenshots --no-deps`, on the run's data, after 16cf04f: 18:04:10 to 18:04:58, **passed**. 74 files in `apps/web/test-results/T-077/`, git-ignored:
   - T-076's set again, `<page>-1440-light.png` and `<page>-1440-dark.png` for: a-server, activity, activity-none-yet, add-server, instance-an-update, instance-backups, instance-logs, instance-metrics, instance-off-production-mail, instance-overview, instance-repositories, instance-settings, instance-settings-a-version-compared-with-the-current-file, instance-settings-odoo-conf-s-history, instance-settings-odoo-conf-with-unsaved-changes, instance-shell, instance-updates, instances-as-a-list, instances-as-cards, instances-none-yet, new-instance, new-instance-no-server-yet, new-team, overview, overview-empty-team, servers, servers-none-yet, team-settings-backup-storage, team-settings-general, team-settings-members, team-settings-notifications, team-settings-notifications-with-a-destination, teams; and `instances-as-a-list-768-light.png`, `instances-as-a-list-768-dark.png`.
   - New, on shop's page: `command-menu-1440-{light,dark}.png` (open, nothing typed: Actions, then Go to), `command-menu-search-1440-{light,dark}.png` ("web": web-1 with its glyph, and the Webhooks team), `keyboard-shortcuts-1440-{light,dark}.png`.
   - The fixes show in `overview-1440-*` (equal halves, "Nothing needs attention", "5 min"), `instance-overview-1440-*` (the Activity column's short times), `instances-as-a-list-768-*` (one 36px row, the list scrolling sideways), `instances-as-a-list-1440-*` (CPU and RAM over their bars), `instance-repositories-1440-*` and `team-settings-notifications-with-a-destination-1440-*` (one line).

   Playwright empties `test-results/` when it starts, so any later run in this worktree deletes them.

### Small decisions to review

- **Actions offers every page-bar action,** Open Odoo and Remove instance… included, in the bar's order with destructive ones last and red; disabled ones show disabled. A command keeps its button's name.
- **Open shell is a command,** registered beside its Shell tab with the same role check, because it is a control without a page-bar button.
- **Go to lists Settings' tabs** (Members, Backup storage, Notifications) with "Settings" as their detail, and drops a page already offered under Actions (New instance on Instances).
- **With nothing typed** the menu shows the first 8 instances and 5 servers; Teams is not capped and comes from the session (`/auth/me`), not a search.
- **Results from the previous search stay** while the next one loads, but only those whose name or host still matches, so Enter never opens a stale result.
- **A chosen page opens at once; a chosen button runs once the menu has closed**, so the dialog it opens takes focus and gives it back properly.
- **External links** (Open Odoo) open in a new tab, as the button does.
- **Key hints read "G then O"**; the dialog explains they don't work while typing, except ⌘K.
- **`C` is on Instances and Servers,** the two lists the spec names; the Teams list has no shortcut. Any single-letter `shortcut` on a page action works the same way.
- **"Keyboard shortcuts ?" in the user menu,** so the dialog can be found without knowing `?`.
- **⌘K does nothing over another dialog or menu,** so it cannot stack dialogs; pressed again it closes the menu, as Ctrl+K does.
- **`aria-activedescendant` workaround:** cmdk 1.1.1 leaves it out when it selects the first option itself; `Command` in `ui/command.tsx` copies the selected option's id onto the input.
- **An empty Recent activity** is one row too, like Needs attention.
- **The activity row's title** is "message", a line break, then "actor, date"; the time itself has no title.
- **The menu's list scrolls** inside a height capped at min(480px, 70% of the viewport).
- **Repositories' URL and deployed message** are cut at 288px with their full text as title, so the row keeps one line without making the list very wide.

### Follow-ups

- **cmdk 1.1.1 leaves `aria-activedescendant` out** when it selects the first option itself; `ui/command.tsx` works around it. Drop the workaround when cmdk fixes it upstream.
- **`C` on the Teams list** (New team) would follow the same rule; the spec names only lists in a team, so I left it out.
- **The Next.js dev badge** still covers the sidebar's foot row in development (T-076's follow-up).
- **A team's base domain cannot be cleared** once set, so `instances.spec.ts` cannot rerun on the same stack (T-076's follow-up).
