---
id: T-045
title: Project record: pipeline, builds, backups, activity, settings
area: web
status: done
depends_on: [T-042, T-043, T-044]
---

# T-045: Project record: pipeline, builds, backups, activity, settings

## Goal

A project opens on its pipeline: stage columns of live branch cards, with tabs for builds, backups, activity and settings, on the kit's fixed positions.

## Context

- The plan, **Task 6**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 6 lists them.

## Acceptance criteria

1. The five e2e tests in the plan's Task 6 pass, including a card moving from Building to Running without a navigation.
2. Every v1 criterion the touched specs proved is still proven. The Projects list and New project pages are on the kit, built like the Servers list (owner's review).
3. Lint, unit tests and the build pass; the full e2e suite passes on a fresh stack (run only when the owner says the machine is free).

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes

**Done,** in lean mode: built and unit-tested, then proven with T-046 in one browser run of the deploy chain, on a fresh stack holding both branches: 36 passed in 28.4 minutes, from `setup` through `chromium`, `deploy`, `monitor`, `devtools`, `instance`, `stages` and `backups` to the pipeline's first test. Its one failure was this task's own spec, which expected 201 where deploying a branch answers 202 (the API's contract since T-020), and the three tests after it waited. With that fixed, and the search test made to press "/" until the pipeline hears it (the pipeline hydrates after the header), the `pipeline` project passed 5 of 5 on the state the chain left; no source file changed between the two runs. Lint, the unit tests (143, 42 files, with T-046) and the build pass. Started by T-045's first agent; finished by the one web agent after T-044 and T-048 landed.

1. **The plan's tests** (`e2e/pipeline.spec.ts`, in a `pipeline` Playwright project after `backups`):
   - `a branch built from another browser context moves from Building to Running on this page without a navigation, with a toast`
   - `a building card shows an indeterminate bar and the current step`
   - `search narrows the cards to matching branches`
   - `renaming the project saves only when changed, and Cancel restores it`
   - `Remove project is only in the "⋯" menu and the danger zone`
2. **Every check the touched specs made is kept,** on cards, columns, the Deploy a branch dialog and the tabs: `projects`, `stages`, `backups` and `monitoring` passed in the same run. The Projects list and New project are on the kit, built like the Servers list.
3. Lint, unit tests and the build: `dc run --rm dev pnpm --filter @zill/web lint|test|build`, and `tsc` over `src/` and `e2e/`.

**Built:**

- **The project record** in `projects/[projectId]/(record)/`: `layout.tsx` renders `ProjectRecord` (breadcrumb, name, repository, Odoo and server; Deploy a branch as the primary action, then "⋯" with Settings and Remove project, last and red), with the tabs Pipeline, Builds, Backups, Activity and Settings. The instances stay outside the group, so their pages get no project tabs.
- **Pipeline:** search and Status in the toolbar, the columns Development, Staging and Production with what a build does there, and a card per branch (`pipeline-card.tsx`): its status, commit, when it was deployed and how long it took, the building card's indeterminate bar and current step, "Copied from production N min ago", production's memory and last backup. `lib/pipeline.ts` turns a `BranchDto` into what the card shows, on the server, so the text matches on hydration.
- **The branch menu** is the card's "⋯": Deploy, the stage changes, then Remove branch, last and red, through the kit's `ConfirmDialog` (the typed name where production is involved, as before). **Deploy a branch** is a dialog (shadcn's `dialog`, added through the CLI) that closes once the build is queued.
- **Builds, Backups and the Projects list** use the pager with search and filters on the server (T-048): each reads `?page=`, `?q=` and its filter (Odoo version, or status) and asks for one page. Projects take their branch counts from the list (`branchCount`) instead of one request each; the Backups tab asks once with `projectId` instead of once per instance. New project asks for every server (`limit: 100`).
- **Activity tab:** the project's `ActivityFeed` (T-044), its latest 25, with View all to the team's Activity filtered to it.
- **Settings:** name and repository (`PATCH`), the Odoo version and server shown but fixed, the deploy key and webhook URL to copy, the form footer, and Remove project in the danger zone (typed name).
- **Live:** the record's pages are server-rendered, so T-044's provider refreshes them on every event; the pipeline renders from its props. A build's log keeps polling while it runs, as the design keeps for log text.

**The owner's bug in T-044's live layer, fixed here:** the header often said Reconnecting on the dev stack.

- **What I found:** on a fresh stack the stream held in every reproduction: navigating Projects, Servers and Activity (one events request), refreshing on events made from another browser, and 90 s idle. But the header said Reconnecting at the first error and from the moment a tab was hidden, so every reopen flashed it: a tab shown again, and every restart of the watched dev servers, which happens on every merge into the main checkout. After such a restart `EventSource` reconnects on its first URL, which is why the logs show reopens without `?after=`.
- **The fix** (`live/live-provider.tsx`): Reconnecting shows only once the stream has been down for 2 seconds; a hidden tab leaves the header as it was; the provider's effect depends on the team alone (the page refresh is an Effect Event), so no re-render, whatever router object it brings, reopens the stream.
- **Proof:** the unit tests `keeps one stream while the team's pages change, and opens another for another team` and `a short drop and a reopen after the tab was hidden never show Reconnecting` (both failed before the fix), and `live.spec.ts`'s `navigating between a team's pages keeps its one event stream open` (one events request across Projects, Servers and Activity, past the grace), with `blocking the events route shows Reconnecting, unblocking returns to Live` still passing.

**A server's first deploy gets 25 minutes** in `projects.spec.ts` (the test 30). In a first combined run it succeeded after 17 minutes, past the 15 the spec waited: it clones Odoo and compiles `libsass` (no aarch64 wheel for Python 3.10), slower while other stacks share the machine. Later instances deploy in minutes. The spec proves it succeeds, not how fast.

**Choices made here:**

- A project row's "⋯" opens its Settings tab, beside Remove project.
- A backup outlives its instance: one of a removed branch shows its host name and opens nothing (`DataList`'s `rowHref` may return undefined).
- The project's not-found page is on the kit, with a way back to the projects.
- `lib/format.ts` (times and sizes in words), `lib/request-time.ts` and the indeterminate bar are shared with T-046, byte for byte.

**For later (scope frozen):** backups' `q` searches the host name only (T-048), which holds the branch's name, so searching by branch works in practice; an api task could make it search the branch itself.

**Outside the web area:** nothing.
