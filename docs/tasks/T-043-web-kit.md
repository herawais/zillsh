---
id: T-043
title: Layout kit, header and the simple pages
area: web
status: done
depends_on: []
---

# T-043: Layout kit, header and the simple pages

## Goal

Every screen gets built from one kit of templates with fixed positions, the dashboard gets its Heroku-style header, look and fonts, and the servers, team settings and auth pages move onto the kit.

## Context

- The plan, **Task 4**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 4 lists them.

## Acceptance criteria

1. The five unit tests in the plan's Task 4 pass.
2. Servers, a server, team settings (General, Members, Backup storage, Notifications) and the auth pages use the kit; old Members and Settings URLs redirect.
3. Lint, unit tests and the build pass; the full e2e suite passes on a fresh stack (run only when the owner says the machine is free).

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes

**Done.** Lint, the unit tests (84, 31 files) and the build pass. The full e2e suite passes on a fresh stack: 27 tests in 31.1 minutes, every project from `setup` to `backups`. An earlier run stopped at the bootstrap in `servers.spec.ts`: the host's network was down to about 100 KB/s, so `uv python install` on the test server outran the 5-minute timeout (the page showed Bootstrapping and the growing log). The rerun, once the network was back, passed.

1. **The plan's five tests** pass, in `src/components/kit/`: `ActionsMenu puts destructive items last, after a separator`, `FormFooter disables Save until dirty and saves on Ctrl+S`, `ListToolbar focuses search on "/" but not while typing in an input`, `ConfirmDialog enables confirm only after the typed name matches`, `RecordTabs marks the current tab with aria-current`. Every other organism has a test too: the page header's fixed action order and single `data-primary-action`, the data list's row link, row click and "⋯", its empty, loading and error states, the danger zone and the form section (16 kit tests).
2. **The pages on the kit,** each proven in the browser by the specs:
   - Servers (`servers.spec.ts`): a List page with search first (`"/"` focuses it), a status filter, the count, rows that open the server and a row "⋯" with "Delete server…" last, red. A server: the kit's header (status pill, `user@host:port`, "Bootstrap again" as the primary action, "⋯" with "Delete server…"), its sections, and a danger zone; deleting goes through a confirm dialog. Adding a server is a form with the kit's sections and footer (Cancel, then Save).
   - Team settings (`teams.spec.ts`, `monitoring.spec.ts`, `projects.spec.ts`, `backups.spec.ts`): a Record page under the header's Settings with the tabs General, Members, Backup storage and Notifications. Every former check is kept: invites, role changes, a developer's lack of controls, the only owner's refused leave (now through the row's "⋯" and a confirm dialog), renaming, deleting after typing the name (now in the danger zone), the base domain, backup storage, and the webhook's secret shown once.
   - Old URLs (`shell.spec.ts`): `/teams/:id/members` opens the Members tab and `/teams/:id/settings` the General tab (307 redirects in `next.config.ts`).
   - Auth pages: the Zill mark above the card and bold titles; `auth.spec.ts` and `auth.setup.ts` pass unchanged.
3. Lint, unit tests and build: `dc run --rm dev pnpm --filter @zill/web lint|test|build`. The e2e suite as above.

**The kit's API for T-044 to T-047.** Everything is in `src/components/kit/` and follows the plan's Task 4 names and props. Where it adds to them (all optional, so the plan's calls work as written):

- `PageHeader({ breadcrumb, title, pills?, meta?, actions? })` (`page-header.tsx`, a client component). Renders `data-page-header`; the actions sit in `data-page-actions`, always secondary, then primary (`data-primary-action`), then the "⋯", whose button is named "More actions".
  - `Action = { label; onClick?; href?; disabled? }`. An `href` renders a link; an absolute one (`https://…`) opens in a new tab with an arrow icon, as "Open Odoo" needs. Buttons are disabled until hydrated.
  - From a server component only `href` actions work (functions cannot cross into client components). A header with buttons belongs in a client component.
  - Also exported: `Crumb`, `PageHeaderProps`.
- `ActionsMenu({ label, items, appearance? })` (`actions-menu.tsx`): `appearance` is `"outline"` (default, page headers) or `"ghost"` (rows and cards). Non-destructive items keep their order; destructive ones come last, after a separator (none when there are no others), red, with `data-destructive`. No items: renders nothing. Exports `Action` and `MenuItem`.
- `ListToolbar({ search, filters?, count? })`: renders `data-list-toolbar`; the search is a `searchbox` named by its placeholder. `"/"` focuses it unless the key is pressed in a field or inside an open dialog or menu.
- `DataList<T>({ columns, rows, rowHref?, rowMenu?, empty, state?, rowKey?, rowLabel? })`: `rowKey` gives React keys (default: the index); `rowLabel` names the row's "⋯" as "Actions for <label>". With `rowHref`, the first column's cell is the link to the record and a click anywhere else on the row opens it too. The actions column exists only with `rowMenu`; a row whose menu is empty shows no button. Works in server components when the menu items are links only.
- `RecordTabs({ tabs })`: a `nav` named "Sections"; the current tab is the one whose `href` is the longest equal to, or a parent of, the path, so the overview matches only itself and `/builds/<id>` stays on Builds. Exports `RecordTab`.
- `FormSection({ title, description?, children })`: a region named by its title. Server-safe.
- `FormFooter({ dirty, saving, onCancel })`: Save is `type="submit"`, enabled only when `dirty && !saving` and hydrated, reads "Saving…" while saving. `⌘S`/`Ctrl+S` submits the footer's form (not one in another form that has the focus) and never opens the browser's save dialog. While dirty, reloading or closing the tab asks first (`beforeunload`).
  - Pair it with `useDirtyForm()` (`src/hooks/use-dirty-form.ts`): `{ formRef, dirty, reset, markSaved }`. Put `formRef` on the `<form>`; it compares the fields' current values with those at mount or at the last `markSaved()`, from native input events. `reset()` is Cancel for uncontrolled fields; reset your own state beside it.
- `DangerZone({ items })`: renders `data-danger-zone`, a region named "Danger zone", as wide as its column (put it in the 720px column of a Settings page).
- `ConfirmDialog({ title, description, confirmLabel, destructive?, typeToConfirm?, onConfirm, trigger?, open?, onOpenChange? })`: an `alertdialog`; its footer reads Cancel, then the confirming button (solid red when destructive).
  - `trigger`: a string renders a button styled for it (red outline when destructive, as in a danger zone); an element is used as the trigger itself. Leave it out and pass `open`/`onOpenChange` to open it from a "⋯" item, as `servers-list.tsx` and `team-members.tsx` do.
  - `typeToConfirm`: a textbox labelled "Type <value> to confirm"; confirming stays disabled until it matches exactly.
  - `onConfirm`: the dialog closes when it resolves; when it throws, the error's message shows in the dialog (`role="alert"`) and it stays open. `orThrow(call)` in `src/lib/api/error-message.ts` turns an API call into that: it returns the data or throws the message to show.
- `StatusPill({ status })`: pass the **word** to show; the color follows it: green Running, Succeeded, Ready; amber Building, Bootstrapping, Queued, Removing, Restoring (with a spinner, a clock for Queued); red Failed, Unreachable; grey otherwise. `statusWords.server|instance|build[apiStatus]` gives the words; an instance being deployed and a running build are both "Building".
- `StagePill({ stage })`: Production indigo, Staging cyan, Development grey, square-cornered so it never reads as a status.
- `ListPage({ header, toolbar?, children })` and `RecordPage({ header, tabs, children })`: `header` is `PageHeaderProps`, not an element, so a page cannot put anything else there. A list that filters in the browser renders its own `ListToolbar` first in `children` (search and rows share its state), as `servers-list.tsx` does. Put `RecordPage` in the record's `layout.tsx`, as `settings/layout.tsx` does.
- Also in the kit: `PageSkeleton` and `SectionSkeleton` (`page-skeleton.tsx`) for Suspense fallbacks, so page files need no atoms; `ClickableRow` is the data list's own.
- `AppHeader({ teamSwitcher, live?, notifications, userMenu })` (`src/components/app-header.tsx`): T-044 fills `live` in `src/app/(app)/layout.tsx`. **Mind for T-044:** the header is rendered by `(app)/layout.tsx`, above `teams/[teamId]/layout.tsx`, so a `LiveProvider` placed in the team layout does not wrap the header, and a `LiveIndicator` in the `live` slot cannot read its context. Either mount the provider in `(app)/layout.tsx` around the header and the page (it can read `teamId` with `useParams`), or share the status through a small external store.

**Choices made here:**

- **The look:** the mockups' neutrals as tokens (`#f6f7f9` ground, white surfaces, `#e4e7ec` borders, `#475467` muted text), indigo `#4338CA` as `--primary` (`#818cf8` in dark mode, with dark text on it), radii of 8px for buttons and fields and 12px for cards (`--radius: 0.5rem`, `rounded-xl` = 12px), 36px fields, 14px body text. Status and stage pills get tinted surface and text tokens, each with a dark pair. Cards everywhere take the 1px border and section titles, so pages not yet rebuilt match too.
- **Atoms changed:** `Button`'s `destructive` is now solid red (confirming buttons), with a new `destructive-outline` for danger zones. The only other user, the restore dialog's confirm, turns solid red, as the design wants.
- **Header:** the Zill mark, the team switcher (its button still named "Team <name>"), Projects, Servers, Activity, Settings, the live slot, the bell and the user menu, as in the mockup. The theme moved into the user menu (Light, Dark, System), since the mockup's header has no toggle. Settings opens the team record on General; the sections and the slots each wait behind their own Suspense boundary, which Cache Components requires for URL hooks.
- **Activity** links to `/teams/:id/activity`, which T-047 creates; until then it is a 404.
- **Team settings:** the title is "Team settings" with the breadcrumb "<team> / Settings". The team's name and its domain share one form and one Save (one `PATCH`); a team without a base domain can be renamed without setting one. Non-owners see the fields disabled, with no footer or danger zone. "Leave team…" and "Remove from team…" are confirmed in a dialog; revoking an invite is not, being the last red item of its row's "⋯" already. Removing the webhook moved to the Notifications tab's danger zone.
- **Servers:** the mockup's Instances, Load, Memory and Disk columns need data the servers list does not return (`ServerSummaryDto`), so the list shows Name, Address, Status and Added. A server without a trusted host key can now be deleted too (before, Delete showed only with one).
- **Old URLs** redirect with 307, not 308, so browsers do not remember them if the paths are reused.
- **"Leaving with unsaved changes asks first"** covers reloading and closing the tab; the App Router has no way to hold an in-app navigation, so clicking a link does not ask.
- **Fonts:** Inter and JetBrains Mono through `next/font/google`, as `--font-inter` and `--font-jetbrains-mono`, mapped to `font-sans` and `font-mono`.
- **Sonner 2.0.8** came through the repo's shadcn CLI (`pnpm exec shadcn add sonner`), pinned exactly; it has no install script. `ui/sonner.tsx` is added but not mounted: T-044 mounts it.
- **Dates in client components** come formatted from the server (`servers-list.tsx`, `team-members.tsx`), as `JoinTeam` already did: formatted in the browser, a date near midnight can render another day than the server did and fail hydration.
- **Specs:** locators only, with every former check kept. New checks: the old URLs redirect and land on the right tab, the theme switches from the user menu, and the servers list's search answers `"/"`. The shell and team-nav unit tests became `app-header.test.tsx` and `team-switcher.test.tsx`; the domain-settings and member-row ones became `team-general.test.tsx` and `team-members.test.tsx`.
- **Removed:** the sidebar shell (`app-shell`, `team-nav`, `theme-toggle`, `ui/sidebar`, `ui/sheet`, `ui/tooltip`, `use-mobile`), and `domain-settings`, `team-settings` and `member-row`, replaced by `team-general` and `team-members`.

**Left for the other M7 tasks:** the projects list, a project, a build and an instance keep their pages inside the new header until T-045 and T-046, with the old badges of `status.tsx` and `stage.tsx`, which those tasks replace with `StatusPill` and `StagePill`. Page files that still import atoms, for T-047's lint rule: `(app)/page.tsx`, the five projects pages and `(auth)/invite/[token]/page.tsx`.

**Outside the web area:** nothing. `pnpm-lock.yaml` gains `sonner@2.0.8`, an addition for the `apps/web` importer only; `pnpm-workspace.yaml` is unchanged. If the servers list should show the mockup's instance count and readings, that is an api task: `GET /teams/:teamId/servers` would need them.
