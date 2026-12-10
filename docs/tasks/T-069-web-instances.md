---
id: T-069
title: Instances, repositories and updates in the dashboard
area: web
status: done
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

### What was built (2026-12-10)

Branch `web/T-069-web-instances`, from T-068's branch at d446670 (T-065 merged into it), not rebased on main.

- **API client** regenerated from T-067 and T-068's `docs/api/openapi.json`.
- **Removed:** every page under `projects/`, the pipeline, stage, branch, build and deploy components, with their tests; `e2e/projects`, `stages`, `pipeline` and `settings` specs.
- **Kit** (`src/components/kit/`, each with a unit test): `CardGrid` (cards as a primary or secondary list, two to a row from `lg`), `SortableList` (pointer and keyboard drag and drop, `moveKey`), `UsageBar` (CPU and RAM, `role="meter"`), `ProductionPill`, `EditionPill`, `RepositoryKindPill`, and an `action` slot on `ListHeading`.
- **Header:** Overview, Instances, Servers, Activity, Settings.
- **Instances list** (`/teams/[teamId]/instances`): `ListPage`, toolbar (search, Status filter, Cards/List toggle in `?view=`, pager), `InstanceCard` in a `CardGrid`, or a `DataList` with Name, Status, Server, Version, Edition, Last update, Last backup, CPU, RAM. Paginated; live through the live layer; CPU and RAM asked again every minute.
- **New instance** (`instances/new`): FormSections Instance, Production, Database; live host name preview; 400 field errors under their fields (`lib/field-errors.ts`); then the admin login dialog (`AdminPasswordDialog`, copy buttons, "the only time it is shown"), then the instance. Developers and teams without a ready server get a page that says so.
- **Instance record** (`instances/[instanceId]/layout.tsx`, `InstanceRecord`): breadcrumb, pills (Production, edition, status), meta (URL, server, Odoo version), Update now (secondary), Open Odoo (primary), "⋯" with Copy database from… (managers, not on production), Back up now, Remove instance… last, in red. Tabs: Overview, Repositories, Updates, Logs, Mail (not on production), Shell (`canOpenShell`), Metrics, Backups, Settings.
- **Dialogs:** `UpdateNowDialog` with `UpgradeChoice` (Don't upgrade modules by default; says an update restarts Odoo); `CopyDatabaseDialog` (same server and version, upgrade all by default, a red notice naming what is replaced); `RemoveInstanceDialog` (typed name on production, sent as `{confirmName}`). When a 202 carries `adminPassword`, the admin dialog shows after Update now too.
- **Overview tab:** Instance facts; Last update (status, trigger, progress, commits, Queued/Took/Upgrade, View update); Backup and resources (last backup, CPU and RAM bars); Repositories in order with deployed commits; Activity aside.
- **Repositories tab:** secondary `SortableList` (addons movable, Enterprise last), duplicate-module warning, row "⋯" (Edit…, Show deploy key and webhook, Detach… in red), reorder confirm "Save the new order?" (restarts Odoo) then PUT order, read-only for developers; two-step `AttachRepositoryDialog` (kind, URL, branch, Update on push; Enterprise prefilled and locked; then deploy key, webhook URL and secret, Later or Deploy it).
- **Updates tab:** `UpdatesList` (Commit, Trigger, Upgrade, Status, Queued, Took; search, Status and Trigger filters, pager); a row opens `UpdateView` (status, step, facts, skipped modules, repositories and commits, live log).
- **Logs, Mail, Shell, Metrics, Backups:** the existing content on the new routes; backups use the instance backups endpoint.
- **Settings tab:** General (name, server, version read-only; Domain editable; Production switch for owners, with a confirm), then the danger zone. T-070 adds the file editors between them.
- **Activity and the team Overview** follow instances (an Instance filter and column; production instances link to their record).
- **Browser specs** rewritten (compile and lint; not run): `instances.spec.ts` and `production.spec.ts` are new; `devtools`, `instance`, `backups`, `monitoring`, `shell`, `live`, `teams` and `layout` are adapted. The Playwright project chain: setup → chromium → instances → monitor → devtools → instance → production → backups → layout. `instances.spec` saves shop's id, path, host name and admin password to `e2e/.auth/instance-shop.json`, which the later projects read with `sharedInstance("shop")`; `odoo()` takes the password.
- `apps/web/AGENTS.md` describes the new tree, lists and spec chain.

### Acceptance criteria

1. **Unit tests: pass** (in the final run below).
   - The card in its states, `instance-card.test.tsx`: no repository, not deployed yet, no reading, production without a backup (Never in amber, no Mail), a failed instance.
   - The list columns, `instances-list.test.tsx`: Name, Status, Server, Version, Edition, Last update, Last backup, CPU and RAM.
   - The attach dialog, `attach-repository-dialog.test.tsx`: both steps, Enterprise prefilled and locked, Enterprise disabled once one is attached.
   - The sortable list's order, `kit/sortable-list.test.tsx`: keyboard, pointer, Escape, fixed rows.
   - The upgrade choice, `upgrade-choice.test.tsx`.
   - The admin password dialog, `admin-password-dialog.test.tsx`.
2. **Lint, tsc, the unit tests and the build: pass.** One run on 2026-12-10 at 13:10:
   - `dc run --rm -T dev sh -c 'cd apps/web && pnpm exec eslint; pnpm exec next typegen; pnpm exec tsc --noEmit; pnpm exec vitest run'`: eslint exit 0, tsc exit 0, vitest 57 files and 213 tests passed in 23.4 s. 31 s in all.
   - `dc run --rm -T dev pnpm --filter @zill/web build`: exit 0, compiled in 3.5 s, 32 pages, 11 s in all.
   - The fixes to `e2e/helpers.ts` made during the screenshots (below) were linted and type-checked again: eslint 0, tsc 0.
3. **The browser specs: deferred to the end of M12 by the owner.** They compile and lint (eslint and tsc cover `e2e/`) but were not run. The screenshot run covered the instances path once: bootstrap, New instance, the admin dialog, attach, Deploy it, and every tab.
4. **`grep -rni 'project\|pipeline\|stage' apps/web/src`: 0 matches.** Nothing remains in `src/`. In `e2e/`, "project" still means a Playwright project (in `playwright.config.ts`, spec comments and `apps/web/AGENTS.md`).
5. **Screenshots at 1440 px:** in `apps/web/test-results/T-069/` (git-ignored), taken on 2026-12-10 on a fresh t-069 stack (`dc down -v`, then the e2e steps of the web brief). There was one account, the test server bootstrapped as build-server, and one 17.0 instance, "shop", with demo data. Its creation took 7m 37s. The fixture repository was attached, and Deploy it succeeded in 12 s.
   - Instances list: `22-instances-cards.png`, `23-instances-list.png` (`01-instances-empty.png` is the empty list).
   - New instance: `02-new-instance.png`, `03-new-instance-filled.png`.
   - The admin dialog: `04-admin-login-dialog.png`.
   - Each tab of the deployed instance:
     - `10-tab-overview.png`, `11-tab-repositories.png`, `12-tab-updates.png`
     - `13-tab-logs.png`, `14-tab-mail.png`, `15-tab-shell.png`
     - `16-tab-metrics.png`, `17-tab-backups.png`, `18-tab-settings.png`
   - The update view: `09-update-view.png`.
   - The Overview during creation: `05-overview-creating.png`.
   - The attach dialog: `07-attach-dialog-1.png`, `08-attach-dialog-2.png`.
   - The Update now dialog: `19-update-now-dialog.png`, `20-update-now-dialog-modules.png`.
   - Also: `06-repositories-empty.png`, `21-more-actions-menu.png`, `24-team-overview.png`.
   - The dialog shots are full-page captures of a page taller than the window. The dimmed backdrop covers only the first 900 px of them: this comes from the capture, not the page.

### Found while taking the screenshots

- On first load, `next dev` hydrates the New instance form after the header. A name typed before then is reset to empty by React, so the browser refused the submit with "Please fill out this field". `createInstance` in `e2e/helpers.ts` now types the name until the host name preview shows it. The preview follows the name only once the form is hydrated.
- Every form's submit, Create instance included, stays disabled until a field changes, so it can't be the signal that the page is hydrated.
- The API names a repository after its URL's path: `git@testserver:/srv/git/sample_addons.git` becomes "srv/git/sample_addons". The specs match rows on "sample_addons".
- The update that Deploy it queues has the trigger "Repositories" (the API's `repository` trigger), not "Update now".

### Small decisions (mine)

- **Restart is not in the "⋯" menu.** The API has no restart endpoint (see "For the api" below). The menu is Copy database from… (managers, not on production), Back up now, then Remove instance… in red.
- **The attach dialog:**
  - Deploy it runs Update now with no module upgrade, then opens the update's page. Later just closes the dialog.
  - Update on push starts on off production and off on production. It is off and locked for Enterprise.
  - Enterprise can't be chosen once the instance has one ("Already attached: an instance has one.").
  - The access view shows the webhook URL and secret only when Update on push is on.
- **Show deploy key and webhook** (row menu) always shows the webhook, with a note when Update on push is off.
- **The duplicate-module warning** comes from the latest finished update, or else the current one.
- **The reorder confirm** says Odoo restarts. After saving, the list shows the saved order until the page refreshes.
- **Settings tab:**
  - The Production switch sits in the General panel and applies right after its confirm, not with Save.
  - Admins don't see the danger zone on production.
  - Developers see General read-only, with a sentence that says so.
- **Removing:**
  - A production instance asks for its typed name, sent as `{confirmName}`.
  - Removing opens the Instances list.
- **Back up now** moved from the Overview to the "⋯" menu, the only place for it. Its notice reads "A backup of shop is queued."
- **The admin login dialog** shows after creation, and after any Update now whose 202 carries `adminPassword`. Its text says "the only time it is shown".
- **The update view** is titled "Update". Its facts are Trigger, Queued, Took, Upgrade and Database ("Replaced by a copy of X" for copies).
- **Trigger words:** Creation, Update now, Push, Repositories, Database copy, Domain, Production.
- **Activity:** an Instance filter and an Instance column replace the old chip. A filter on a removed instance reads "A removed instance".
- **The Instances list** asks for CPU and RAM again every minute, because there is no live event for readings.

### For T-070 (Settings file editors)

- `src/components/instance-settings.tsx` (server) composes the tab: `InstanceGeneral`, a placeholder comment where the editors go, then the `DangerZone`. Add FormSections between them; keep the DangerZone last.
- The routes are `instances/[instanceId]/settings/page.tsx`, under the record layout `instances/[instanceId]/layout.tsx`.
- `e2e/settings.spec.ts` was removed with the old settings form, and its Playwright project with it. T-070 writes the new one. Put it after `production` and before `layout` in `playwright.config.ts`, and use `sharedInstance("shop")`, which is production by then.
- A failed settings version is T-070's, as the coordinator decided.

### For T-071 (Overview dashboard)

- `InstanceCard` (`src/components/instance-card.tsx`) works in server and client components. It takes `{teamId, instance, now}`, where `instance` is an `InstanceDto`.
- Lay cards out with `CardGrid` (`kit/card-grid.tsx`, `kind="secondary"` under a `ListHeading` on the Overview).
- `UsageBar`, `ProductionPill`, `EditionPill`, `StatusPill` and `statusWords.instance` are in the kit.
- `team-overview.tsx` still lists production instances in a `DataList`, linked to `/instances/{id}`. T-071 replaces it.
- `layout.spec.ts` counts `[data-card]` as a CardGrid's rows and requires each card to be bordered.
- The full suite was not run here: criterion 3 is deferred to the end of M12.

### For the api (not edited here)

- **No restart endpoint.** The spec's "⋯" menu has Restart, so the menu leaves it out. A `POST /teams/{teamId}/instances/{instanceId}/restart` (owners and admins, 202 with a run) would let the dashboard add it.
- **No live event for instance CPU and RAM readings.** The Instances list asks for them again every minute.
