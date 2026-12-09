---
id: T-047
title: Team activity and layout enforcement
area: web
status: done
depends_on: [T-045, T-046]
---

# T-047: Team activity and layout enforcement

## Goal

The team's activity has its own page, and the fixed layout can't drift: lint refuses atoms in page files, and a browser check walks every page.

## Context

- The plan, **Task 8**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 8 lists them.

## Acceptance criteria

1. `e2e/layout.spec.ts` passes on every page listed in the plan's Task 8, including its alignment and empty-state checks; the teams list, New team and invite pages are on the kit.
2. The lint rule is on and passes; `apps/web/AGENTS.md` states the layout rules.
3. The full e2e suite passes on a fresh stack: every v1 criterion and M7's.

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes

**Done.** Lint, with the rule on and no exceptions, the unit tests (153, 44 files) and the build pass; `tsc` covers `src/` and `e2e/`. The full browser suite ran once on a fresh stack, the machine to myself: 40 of 41 passed in 46.7 minutes, every v1 criterion and M7's, `setup` through `pipeline`. The 41st, `layout.spec`, hung before checking anything, on a race in the spec (below); with the spec fixed, the `layout` project passed on the suite's stack, twice in a row. No source file changed between the suite and those runs.

1. **`e2e/layout.spec.ts` passes** (in a `layout` Playwright project, last, after `pipeline`): 22 pages, each at 1280 and 1920 px, and 3 empty lists. It walks every page an owner reaches: the teams list, the Projects list, a project's Pipeline, Builds, Backups, Activity and Settings, an instance's tabs, Servers, a server, the team's Settings tabs and Activity, and the empty Projects, Servers and Activity of a fresh team. On each it checks:
   - one page header, at most one primary action
   - delete and remove only in a "⋯" menu (last there), a danger zone or a confirm dialog, with the header's "⋯" opened too
   - the search first in every toolbar
   - **lists:** at most one primary list (`data-list="primary"`), with its toolbar once it shows rows; secondary lists (`data-list="secondary"`, pending invites) under a heading with a count instead; every list a card, and an empty one showing its state inside it
   - on paginated pages, the primary list's pager at the right end of its toolbar
   - **alignment** at 1280 and 1920 px: the page header's left edge, its last action's right edge, and every toolbar and list card line up with the app header's visible edges (the Zill mark and the user menu), and the primary action is rightmost, or only "⋯" follows it
   - **the last pages on the kit:** the teams list at `/teams`, New team, and the invite page.
2. **The lint rule is on and passes:** `no-restricted-imports` refuses `@/components/ui/*` in `src/app/**/page.tsx` and `layout.tsx`, with the message pointing to the brief. `apps/web/AGENTS.md` states the layout rules in a Page layout section.
3. **The full e2e suite passes on a fresh stack:** 40 tests in 46.7 minutes, from `setup`, `chromium` (auth, live, servers, shell, teams), `deploy`, `monitor`, `devtools`, `instance`, `stages` and `backups` to `pipeline`; then `layout`, as above.
   - **Before that run:** a first attempt stopped in `live.spec`, at the team Activity page, which failed: its kind groups were exported from the client list, so the server page got a client reference (they now live in `lib/activity.ts`). `live`, `shell`, `teams` and a server page then passed on a fresh stack (10 tests) before the suite ran again.
   - **The race in `layout.spec`,** and in three other specs that open `/teams/new`: typed before the form hydrates, the team's name becomes the form's starting value, and Create team stays disabled. They now wait for the header's switcher to be enabled before typing.
   - **On the instance's Shell tab** the terminal takes the focus, so the spec sends Escape to the open menu itself.

**Built:**

- **The team's Activity** (`teams/[teamId]/activity`): a List page, searched by message and filtered by project and kind (the API's groups: builds, instances, stages, backups, restores, servers, alerts, members) on the server, with the pager. It reads `?projectId=` and `?instanceId=` from the feeds' "View all"; an instance filter shows as a chip that clears it. Live: the provider refreshes it as activity arrives.
- **The teams list at `/teams`** (a List page, searched by name on the server, with the pager), reached from the team switcher's All teams, above New team (formerly Create team). **`/` opens the team used last**, which the switcher remembers in a cookie (`zill_team`: a team id only, honoured only for a team the user is in), or the first team, landing on its Projects; with no team it asks for a first one, as T-015 tests.
- **New team** on the Form template (Cancel, then Create team); **the invite page** in the auth layout with the kit's page header, a form section and the form footer (the auth column is 512px for it; the login and setup cards keep 384px).
- **A server's runs** under its latest run's log: searched by playbook on the server, with the pager. A run in progress reads "In progress", amber, whatever its playbook.
- **The kit:** `DataList` takes `kind` (primary, the default, or secondary) and marks its card `data-list`; `ListHeading` (a secondary list's title and count); `FormFooter`'s `requireChanges={false}` for a form with nothing to change (joining a team as yourself); the run status words.

**Choices made here:**

- The alignment check covers toolbars and list cards too, not only the header (the owner's catch on Projects against Servers), measured against the header's visible edges rather than its container, so it follows the header as it is (the switcher moved right in e0492ab).
- A server's sections span the content width, as the record pages do, rather than a 960px column, so its runs list lines up with every other list.
- The not-found pages link to `/teams`.
- Phase 1 first put the teams list at `/`; the owner kept `/` opening a team, and the list moved to `/teams` (plan, c4c6ffb).

**For later (scope frozen):**

- **Typing before a form hydrates** makes what was typed the form's starting value (`useDirtyForm` snapshots the fields at mount), so Save stays disabled until the text changes again. People rarely beat hydration, but on a slow connection they could; comparing with the fields' server-rendered defaults would fix it for every form.
- **The Shell tab's terminal takes the focus** while a "⋯" menu is open, so Escape does not close the menu there (a click does).
- The backups search follow-up is already on the roadmap.

**Outside the web area:** nothing.
