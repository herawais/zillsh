---
id: T-069
title: Instances, repositories and updates in the dashboard
area: web
status: todo
depends_on: [T-065, T-067]
---

# T-069: Instances, repositories and updates in the dashboard

## Goal

The dashboard is instance-first:

- the header's Instances page shows instance cards (or a list)
- New instance creates one with a ready database and shows its admin login once
- an instance's record lets people attach and order repositories, update it, copy a database into it, and follow every update

The project pages are gone.

## Context

- [Decision 0004](../decisions/0004-instances-first.md).
- The M12 spec's [Screens](../superpowers/specs/2026-12-10-instances-first-design.md#screens): Header, Instances list, New instance, and the instance record, except its Settings tab. Build them exactly as written. The text is the design: there are no mockups.
- T-065's Notes: the full-width rule and the new `FormSection`.
- T-067's Notes, `docs/api/openapi.json` (regenerate the client) and `docs/api/events.md`.
- Today's pages under `src/app/(app)/teams/[teamId]/projects/`, and `instance-record.tsx`, `builds-list.tsx`, `build-view.tsx`, `instance-overview.tsx`, `deploy-controls.tsx`, the live layer and `lib/roles.ts`.
- The browser suite: `playwright.config.ts` and `e2e/`.

**Branch:** start from T-068's branch, with T-065 merged into it.

## Deliverables

1. **Header and routes:**
   - the header shows Overview, Instances, Servers, Activity, Settings
   - instance pages live under `/teams/[teamId]/instances/[instanceId]/…`
   - every page, component and test under `projects/` is removed, with the pipeline, stage and branch components
   - `lib/roles.ts` follows the spec's Roles table
2. **Instances list:** the spec's toolbar, Cards/List toggle (`?view=`), card and list columns, paginated, and live. A card's status, CPU, RAM and last update follow live changes. The card is a component the Overview reuses (T-071).
3. **New instance:** the form page with the spec's sections, live host name preview, and field errors from 400s. After creation, the admin login dialog (shown once, with copy buttons), then the instance.
4. **The instance record:** the spec's header, pills, actions, "⋯" menu and tabs, with Mail only when not production.
   - **Update now:** a dialog with the upgrade choice.
   - **Copy database from…:** a dialog with the source (same server and version), the upgrade (default all), and a confirm that names what gets replaced.
   - **Remove:** asks for the typed name on production.
5. **Overview tab:** as the spec describes.
6. **Repositories tab:** the ordered list with drag and drop (pointer and keyboard), the duplicate-module warning, the row menus, and the two-step **Attach repository** dialog:
   - kind
   - URL, branch and Update on push. Enterprise prefilled and locked.
   - Attach, then the deploy key and webhook to copy, then **Deploy it** or **Later**

   Developers see it read-only.
7. **Updates tab and update view:** today's Builds design and build view, renamed, with the spec's columns: commits per repository, the upgrade choice, skipped modules, and the live log.
8. **Logs, Mail, Shell, Metrics and Backups:** today's content on the new routes.
9. **The kit:** anything new the pages need (the card grid, a sortable list, a stat bar) goes into `src/components/kit/` with a unit test.
10. **Browser tests:**
    - **Replace** `projects`, `pipeline` and `stages` with:
      - **`instances`:** create a 17.0 instance, see the admin dialog, attach the test repository, deploy it, see the update succeed live, Update now with a module list, open Odoo
      - **`production`:** switch an instance to production as owner (an admin can't), copy its database into a second instance, check the Mail tab rules
    - **Adapt** `deploy`, `backups`, `devtools`, `instance`, `shell`, `live` and `layout` to the new pages.
    - `layout.spec.ts` walks the Instances list in both views, New instance and every instance tab.

## Acceptance criteria

1. **Unit tests:**
   - the card in its states: no repository, no reading, production without a backup, failed
   - the list columns
   - the attach dialog's two steps and Enterprise lock
   - the sortable list's order
   - the upgrade choice
   - the admin password dialog
2. Lint, `tsc`, the unit tests and the build pass.
3. **The new and adapted browser specs pass** against the test server, run one project at a time as the web brief describes. The full suite runs at T-071.
4. **`grep -rni 'project\|pipeline\|stage' apps/web/src`** finds no leftovers of the old model. List anything that remains, and why, in the Notes.
5. **Screenshots at 1440 px,** saved and named in the Notes:
   - the Instances list, cards and list
   - New instance
   - the admin dialog
   - each tab of a deployed instance
   - both views of the attach dialog
   - the Update now dialog

## Out of scope

- The Settings tab's file editors (T-070). Until then the tab shows General and the danger zone.
- The Overview dashboard (T-071).

## Notes
