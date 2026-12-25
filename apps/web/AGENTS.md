# Dashboard (`apps/web`)

The Next.js dashboard. Users manage teams, servers, instances, their repositories, updates and backups here. It talks only to the API.

Read the root [AGENTS.md](../../AGENTS.md) first.

## Owns

Everything in `apps/web/`.

## Does not touch

`apps/api/`, `infra/`, `docs/api/`.

## Contracts

**Reads** [docs/api/openapi.json](../../docs/api/README.md). The API client and its types are generated from this file. Never write API types or request code by hand, and never call an endpoint that is not in the file. If you need one, propose a task for the api area.

**Reads**, from M2, the stream format doc under `docs/api/` for live logs and the web shell.

## Conventions

- **Stack:** Next.js with the App Router, TypeScript in strict mode, Tailwind, shadcn/ui.
- **Package name:** `@zill/web`.
- **Components:** use shadcn/ui first. Add components with the shadcn CLI, run in compose; they land in `src/components/ui/` and belong to us, so edit them freely. Write a custom component only when shadcn/ui has nothing close.
- **Server components by default.** Mark a component `"use client"` only when it needs state, effects or browser APIs.
- **Forms** are validated in the browser for convenience, but the API is the authority. Show the API's error messages. A form uses `method="post"` and keeps its submit button disabled until `useHydrated()` is true and while it submits, as `login-form.tsx` does: a click before hydration would otherwise submit natively, and Playwright does not wait for hydration.
- **Element ids** come from `useId()`, never fixed strings. Next.js keeps pages you navigated away from in the DOM, hidden, so a fixed `id` can exist twice and a label then points at the hidden copy.
- **Accessibility:** every control has a label, everything works with the keyboard, and status is never shown by color alone.
- **Words:** UI text uses the terms from [domain-model.md](../../docs/architecture/domain-model.md). An Instance is an instance, an Update an update.
- **Secrets:** a stored secret is never shown again. The dashboard shows the public part or a placeholder.
- **Tests:** component tests next to the component as `*.test.tsx`, run by Vitest in jsdom. jsdom lacks some browser APIs; stub them in the test file, as `metrics.test.tsx` does for `ResizeObserver`. Other code is tested in `*.test.ts`; start the file with `// @vitest-environment node` when it needs Node rather than a browser, as `route.test.ts` does. Browser tests are Playwright specs in `e2e/`; see End-to-end tests.
- **Versions:** Next.js 16, React 19, Tailwind 4, shadcn/ui 4 with the `base-nova` style. **These components are built on Base UI, not Radix.** Compose with the `render` prop, not `asChild`. Read a component's file before using it.
- **What an instance supports** where it runs is the API's to say, in its `supports`: a tab, an action or a field it lacks is absent, not disabled, so a later release turns it on without a change here. The one exception is Log in as…: where the cluster's file locks fail it stays, disabled, with the API's `loginLinks.reason`, as its owner can put that right. `metricsAvailable` false (no metrics-server) is not a lack of support: say what is missing, never show a zero. `Supported` (`components/supported.tsx`) wraps such a tab's page. A server's `kind`, `ssh` or `cluster`, decides only the server's own pages, and wording (`lib/cluster.ts`). A cluster has no address, user, port or key: never print them without checking.
- **Themes:** light, dark and system, through `next-themes`. Style with Tailwind's `dark:` variant and the CSS variables in `globals.css`; never hard-code colors.
- **Statuses** are a glyph and a word, without a tinted pill (`StatusPill` in `kit/status-pill.tsx`): each kind of status has a glyph of its own shape (filled, turning, queued, failed, unreachable, attention, hollow), so none depends on color. A good status's word is Ink and only its glyph green, so it never reads as a green link beside it; the other words take their tone's color. A good line (the Overview's "Nothing needs attention") follows: a green icon, Ink words. Where a word has no room (the sidebar's Servers), `StatusGlyph` shows the glyph alone, named by the word. Anything else that is good or bad uses the `status-good`, `status-warning` and `status-critical` tokens. The pill is round, 24px, with a Line, on Paper, never tinted. Tags (Production, the edition) are 20px, round and keep their tints; on the ground (the page header) they get a hairline.
- **Charts** use shadcn/ui's `chart` (Recharts), as `metrics.tsx` does: one series per chart in `--chart-1` (a blue validated against both card surfaces with the dataviz palette check), no second axis, a tooltip, and the same values in a table view. A chart with a series per entity (the Overview's servers) takes `--chart-1` to `--chart-8` in that fixed order, at most eight, with a legend; status series (failed updates) take the status tokens.
- **Imports** use the `@/` alias for `src/`.

## Layout

Folders appear when they first hold a file.

```
apps/web/
├─ components.json       shadcn/ui settings
├─ playwright.config.ts  end-to-end test projects
├─ e2e/                  Playwright specs (*.spec.ts, *.setup.ts) and helpers.ts
└─ src/
   ├─ proxy.ts           redirects to /login and /setup before a page renders
   ├─ app/               routes (App Router)
   │  ├─ (app)/          pages that need a session, beside the sidebar and under the top bar
   │  │  ├─ page.tsx     opens the team used last (lib/last-team.ts), or the first; with none, asks to create one
   │  │  ├─ about/       About Zillsh outside a team; /teams/[teamId]/about is the same in a team, with its counts
   │  │  └─ teams/       /teams (the teams list), /teams/new, and /teams/[teamId]/ with setup/ (a new team's step 2), instances/ (the list, new, and each instance's tabs), servers/, activity/, settings/ (General, Members, Backup storages, Integrations and Submodule keys for owners and admins, Notifications) and about/
   │  ├─ (auth)/         /login, /setup and /invite/[token], narrow and centered on Rail, without the sidebar
   │  └─ api/[...path]/  forwards /api/<path> to the API
   ├─ components/
   │  ├─ app-sidebar.tsx  the shell (AppShell) and its sidebar: team-switcher.tsx, the team's sections with their counts, Settings, About and the collapse button
   │  ├─ top-bar.tsx     the top bar beside the sidebar: the menu button below 1024px, the search field, then the live slot, the bell and user-menu.tsx's avatar
   │  ├─ command-menu.tsx  ⌘K's command menu and the keyboard shortcuts' listener and dialog (see Commands and shortcuts)
   │  ├─ kit/            the layout kit: shell.tsx (the sidebar's state, the menu's and the shortcuts dialog's), commands.tsx (the page's actions for ⌘K), shortcuts.tsx (the keys, the `?` dialog), templates, the page header, lists, forms, menus, dialogs, status glyphs, tags, the stat strip and panels; CodeEditor and DiffView, on CodeMirror 6
   │  ├─ notification-bell.tsx  the top bar's bell: the current team's notifications
   │  ├─ instances-list.tsx  the Instances list, as rows or as instance-card.tsx cards (`?view=cards`); instances-view-switch.tsx is the switch at its toolbar's end
   │  ├─ new-instance.tsx  New instance: Start from a new database or a backup (decision 0015), whose picker, preview and after-creation dialog (no admin password, the repositories left out) are backup-source.tsx; admin-password-dialog.tsx shows the admin login once
   │  ├─ instance-record.tsx  an instance's page header (its pills, properties, actions, "⋯" menu and tabs); each tab is a page under instances/[instanceId]/, its content an instance-*.tsx. Its "⋯" Back up now… asks with filestore or database only (back-up-now-dialog.tsx)
   │  ├─ update-now.tsx  Update now and its upgrade-choice.tsx; login-as-dialog.tsx is Log in as…'s (a user of its Odoo, in a new tab); copy-database-dialog.tsx and remove-instance-dialog.tsx are the "⋯" menu's
   │  ├─ instance-repositories.tsx  the Repositories tab, ordered, with attach-repository-dialog.tsx
   │  ├─ history-list.tsx  the History tab's list (T-122): an instance's updates, backups and restores, newest first, filtered by kind and status; instance-history.tsx reads it, lib/history.ts words its rows. An update opens update-view.tsx, its page (its commits and log, still at …/updates/<id>, with a link back to History); a backup or a restore opens its log in run-log-dialog.tsx
   │  ├─ metrics.tsx     server and instance charts, and an instance Overview's CPU line; without metrics-server in the cluster, what is missing
   │  ├─ team-overview.tsx  the team's Overview, a dashboard: the stat strip, overview-charts.tsx, attention, activity, production cards
   │  ├─ backups-list.tsx  an instance's backups, each with its contents (with filestore or database only, lib/backups.ts) and storage; a row opens its log in run-log-dialog.tsx, which shows any run's log (History's backups and restores too, and Odoo's zip being prepared), live, and a failed one at its failure (`failureStart` in lib/run-failure.ts). Its "⋯": Download, in Odoo's formats, the zip prepared first on a server (backup-controls.tsx), Restore…, and New instance from this backup…, which opens New instance with it chosen
   │  ├─ backup-storages.tsx  the team's Settings → Backup storages: its storages, added and edited in storage-dialog.tsx; lib/storages.ts words them
   │  ├─ instance-domains.tsx  the Domains tab: each domain's role, certificate (and "via Cloudflare DNS", or in the cluster Waiting while cert-manager keeps trying; an error opens whole) and DNS check (with a proxied domain's hint), Add domain, a row's "⋯", and its domains run
   │  ├─ integrations.tsx  the team's Settings → Integrations: a section per service, Cloudflare's, Hetzner Cloud's and DigitalOcean's (M23), each token added and replaced in its dialog; lib/providers.ts words the providers
   │  ├─ submodule-keys.tsx  the team's Settings → Submodule keys (decision 0018), the dialog that adds one, and SubmoduleKeyChoice, a repository's choice of them when attached and edited
   │  ├─ add-server.tsx  Add server: Where (this server, a server I have, or Create on each connected provider), then its form; a server's page is server-view.tsx, its removal delete-server-dialog.tsx
   │  ├─ instance-database.tsx  the Database tab: the database's and filestore's sizes now and over 30 days, and how to connect
   │  ├─ instance-log.tsx  the Logs tab's log viewer: follow, search, the level filter, error jumps, Load older, wrap and download; lib/odoo-log.ts reads the levels
   │  ├─ instance-settings.tsx  the Settings tab: instance-general.tsx, instance-backup-storage.tsx (the storage it backs up to), then a settings-file.tsx each for odoo.conf and requirements.txt, with settings-history.tsx
   │  ├─ notification-settings.tsx  the team's Settings → Notifications: its destinations, added and edited in destination-dialog.tsx
   │  ├─ new-team.tsx    a new team's step 1: its name, and team-domain.tsx's domain and certificates (Settings → General's too); team-setup.tsx is step 2, invite links and destinations
   │  ├─ about.tsx       the About page: the version line and whether a newer release exists, Update for the first account and its banner while it runs (on Kubernetes, the helm command instead), links, system info and Copy, credits, the licenses; lib/about.ts has its words, lib/about-server.ts its data
   │  └─ ui/             shadcn/ui components
   ├─ hooks/             use-api-call.ts, use-hydrated.ts, use-dirty-form.ts, use-run-log.ts (a run's log, followed to its end)
   └─ lib/
      ├─ current-user.ts getCurrentUser() and getTeam() for server components
      ├─ roles.ts        the role table: what each role may do
      ├─ sidebar.ts      the sidebar's cookie, and the root layout's script that applies it before the first paint
      ├─ instances-view.ts  the Instances view: list by default, the last choice in a cookie, ?view= wins
      └─ api/            schema.d.ts, generated from docs/api/openapi.json, and client.ts
```

## Page layout

The owner's hard rule: the same thing is always in the same place, so every page has the same structure. Pages are composed from the kit in `src/components/kit/`. A `page.tsx` or `layout.tsx` under `src/app/` imports kit templates and organisms and feature components, never an atom from `components/ui/`: lint refuses it. The design, and the reasons for it, are in [the Cloudflare-style dashboard's design](../../docs/superpowers/specs/2026-12-16-cloudflare-style-dashboard-design.md) (decision 0013). `e2e/layout.spec.ts` walks every page and checks the positions below.

- **The shell** (`AppShell` in `app-sidebar.tsx`, around every page with a session): the sidebar on the left, full height, and beside it the content area (`ShellContent`): the top bar, then the page's `main`.
  - **the sidebar,** an `<aside>` named "Sidebar", 256px, Paper with a Line at its edge, sticky and full height: the team switcher (the Zillsh mark and the team's name, or "Zillsh" outside a team) in a 58px row with a Line under it; then Overview on its own, and two groups, each a `role="group"` named by its label: **Resources** (Instances and Servers, with their counts, Servers with a red glyph when one has failed or is unreachable) and **Team** (Activity, Settings, About). Items are 34px. Its foot is a 48px row with a Line above: the collapse button
  - **the top bar** (`TopBar` in `top-bar.tsx`), the page's banner, named "Top bar": 58px, as Cloudflare's, sticky at the top, Paper with a Line under it and no shadow, from the sidebar's edge to the window's. Its Line continues the one under the team switcher's row, as tall. At its start, below 1024px only, the menu button, in the same 58px row; in the middle of the content area, the search field, which opens the command menu (`⌘K`): 36px tall, the kit's control height, up to 480px wide, and below 768px a 28px search icon button; at its end, 24px in, Live, the bell with its unread count, then the user's 28px avatar, which opens the user menu, all on one 28px line. Outside a team only the avatar shows there. Live, the bell and the avatar keep their 28px though the kit's controls are 36px. It is the only thing that sticks
  - outside a team (the teams list, New team) it is the same, with About alone in the sidebar
  - from 1024px the sidebar collapses to 56px of icons with tooltips, a Line in place of each group's label, with `[` or its button, and the top bar starts at its new edge; `zill_sidebar` keeps the choice and `lib/sidebar.ts`'s script applies it before the first paint, through `<html data-sidebar>` and Tailwind's `collapsed:` variant
  - below 1024px the sidebar is hidden; the top bar's menu button opens it as a sheet over the page, which is inert meanwhile, the top bar with it; Escape, the backdrop or a navigation closes it, and focus goes back to the button
  - `/login`, `/setup` and `/invite/…` have no sidebar and no top bar: a narrow column centered on Rail
- **Cards on the ground:** the content area is Rail. `main` insets everything by `--inset` (24px, 16px below 768px), which the top bar shares, so the page header, toolbars, cards and their columns all sit between the same two lines. Nothing runs edge to edge. A card (`surface.ts`) is Paper with a Line, 8px corners and `shadow-xs`. Cards stacked in a page are 16px apart (`flex flex-col gap-4`: the templates, `PageContent`, a form); side by side, 16px apart too, the outer ones on the lines.
- **Full width** (decision 0004, point 13, as amended by M15): content spans the window beside the sidebar, 24px in on both sides. No element inside `main` has a narrower `max-width`, except text cut short with an ellipsis. Dialogs, menus and popovers keep their own sizes. Loading skeletons are full width too.
- **The page header** (`PageHeader`, `data-page-header`), exactly one per page, 24px under the top bar, and it scrolls away. In order: the breadcrumb (Ink 2 links, without the team, which the sidebar shows), only when the page has a parent; the title, the page's only h1, at Title (24px below 768px), with its pills beside it, and at the right of the same line the secondary actions, the one primary action, then "⋯", all 36px, the last ending on the content's right line, under the avatar (below 640px a secondary action marked `menuOnPhone`, which has no room there, is the first item of "⋯" instead); one line of description (Ink 2), or the record's properties (each an icon and a value, 20px apart, never middle dots); then the tabs. 24px under it, the page.
- **Templates:**
  - a list is a `ListPage`: the header with a description, then the toolbar, then the list
  - a record (an instance, a server) is a `RecordPage`, in the record's `layout.tsx`: the header with the breadcrumb, the name and its pills, the properties, the actions and the tabs
  - Team settings is a `RecordPage` too: the title "Settings", a description and its tabs
  - a form page (New team, New instance, Add server) is a `FormPage`: the header with the breadcrumb and a description, then `FormSection`s and the `FormFooter`; Settings ends with a `DangerZone`. Next.js keeps the last pages visited, with their state (Cache Components' `<Activity>`); `FormPage` starts its children again on every visit by link, kept on Back and Forward (`FreshOnVisit`, keyed on `useRouter().bfcacheId`). So keep a form's state in a component inside `FormPage`, never in the one that renders it
  - a failed run (an instance's last update, a server's last bootstrap or its creation at a provider) is a `FailureBanner` between the header and the content: a rounded box in the critical colors, 16px side padding and 12px above and below, with the step it failed at, the error's first line and Retry for those who may run it. Step and error come from the end of the run's log (`lib/run-failure.ts`) until the API gives them
  - a state that limits the record (a stopped instance) is a `StatusBanner` in the same place, on the neutral surface: the status's glyph, what it is, one line on what it means, and the action that ends it (Start) for those who may. What the API refuses meanwhile is disabled, with its reason: under a menu item's label; for a header button, which stays focusable (`aria-disabled`), as its tooltip on hover and focus and its description; after the command menu's entry
- **Forms and settings are two-column sections** (`FormSection`):
  - each section is a card with 24px padding; from `lg` (and once the card is wide enough), its title (Emphasis) and a one- or two-line description (Ink 2) take the left third, and its fields the right two thirds; below that they stack
  - fields take the column's width; short related fields (soft and hard memory) may sit two to a row
  - the `FormFooter` is a 60px card as wide as the form, its buttons at the right, sticky 16px above the window's bottom while its form has changes; on an instance's Settings tab it shows only once its form has changes (`onlyWhenDirty`); `FormNote` is the same card for a note in place of the footer
  - the `DangerZone` is the last card, a section with a red border and title
  - only a side-by-side diff (`DiffView`) may span the card's width: its section is `wide`, the title above
- **Delete and remove** appear only as the last, red item of a "⋯" menu (`destructive: true`), in a `DangerZone`, or in a `ConfirmDialog`, never as a button beside other actions.
- **Lists:**
  - a page has one primary list (`DataList`, or `CardGrid` for cards, `data-list="primary"`), under a `ListToolbar`: a row on the ground 16px above the list, the 36px search first, then filters as 36px selects, then at the right the count or the list's own controls (`end`); "/" focuses the search
  - a `DataList` (and a `SortableList`) is a card: a 40px header on Rail, 44px rows with a Line between them, cells 12px apart and 16px from the card's edges; no cell wraps, so a row is always one line (put a second value beside the first, not under it); a wide list scrolls sideways inside itself, never the page
  - the pager is the list card's 52px foot (`data-pager`): the range at the left, Previous and Next at the right; under a grid of cards it sits below the grid
  - a record's tab may add secondary lists (pending invites on Members): `kind="secondary"`, under a `ListHeading` with their count instead of a toolbar; two lists on a page are 24px apart
  - a row opens its record, and its own actions are in a "⋯" at its end, shown on hover and on keyboard focus; a row whose detail is a dialog (a backup's or a restore's log, on Backups and History) opens it in place, `rowOpen`: its first cell is a button, and focus comes back to it when the dialog closes
  - empty, loading and error states are centered inside the list's card, 48px above and below (`EmptyState`), never bare text; a page that is all message (not found, not allowed) uses `PageMessage`
  - cards (the Instances cards view, the Overview's production instances) are Paper with a Line, 8px corners, 16px padding and `shadow-xs`, two to a row from `lg`
- **The Instances list** shows as a list by default; Cards is the option (`?view=cards`). The two-icon switch at its toolbar's end changes it and `zill_instances_view` keeps the last choice; a `?view=` in the URL wins over it.
- **Paginated lists** (25 a page, the page in `?page=`, search and filters on the server): the teams list (`/teams`), Instances (both views), Servers, an instance's History and Backups, the team's Activity, Members, a server's runs. Not paginated: an instance's Repositories (a short ordered list), the bell, and an Overview's activity feed.
- **Record tabs** (`RecordTabs`): a segmented control, a 36px track on Hover with a Line, the current tab a Paper segment; links with `aria-current="page"`, the overview first, Settings last; too many for the width, the track scrolls inside itself. A page under a tab's URL is that tab's, and so is one under its `also`: an update's page, under …/updates/, is History's, and the old …/updates address redirects to …/history (`next.config.ts`).
- **The Overview:** a `StatStrip`, one card of five `Stat`s separated by Lines (label, value, then the note line, colored only when bad); charts and lists in `Panel`s: a Line-bordered box on Rail with a 44px header (its title in Ink 2, its action at the right) and the content in a Paper card in it; Needs attention and Recent activity are 44px rows (`panelRows`, `panelRow`).
- **Forms:** labels above the fields, help text below, errors under their field. The footer reads "Unsaved changes", then Cancel, then Save (or "Create …") on the right, enabled once something changed; `⌘S`/`Ctrl+S` saves. Dialogs end the same way, with right-aligned buttons. A `ConfirmDialog` (`ui/alert-dialog.tsx`) keeps its width, 448px or 512px when `wide` (320px below 640px): its content never widens it, and a long label (a removal's) wraps inside its button, which grows taller.
- **Something the kit lacks** is added to `src/components/kit/` with a test, rather than placed in a page by hand.

## Commands and shortcuts

**The command menu** (`CommandMenu` in `components/command-menu.tsx`, in the shell's `commandMenu` slot) opens with ⌘K, Ctrl+K or the top bar's search field. It is a cmdk combobox in a 640px dialog (`ui/command.tsx`). Its groups, in this order, each left out when nothing matches: **Actions** (the shown page's), **Go to** (the team's pages, then New instance and Add server for the roles allowed), **Instances** and **Servers** (the list endpoints' `q`, 150ms after the last key, at most 8 and 5), **Teams** (the user's others). Choosing a page navigates at once; a button's handler runs once the menu has closed, so a dialog it opens returns focus properly.

**A page's actions are its page header's.** `PageHeader` offers its secondary actions, primary action and "⋯" menu to the menu through `usePageActions` (`kit/commands.tsx`), so a command runs exactly what its button runs, with the same label and the same role checks. Next.js's hidden pages run no effects, so their actions leave with them.

To add a command:

- **A button of a page:** put it in the page header (`actions.secondary`, `primary` or `menu`). That is all: the menu offers it. Give it an `icon` (lucide), which menus and the menu show; the header's buttons don't.
- **A control that is not in the header** (an instance's Open shell is its Shell tab): call `usePageActions([...])` in the page's client component, with the same `href` or handler and the same role check as the control. A command never exists without its control.
- **A page of the team:** add it to `goToEntries` in `command-menu.tsx`, filtered by `lib/roles.ts` as the page's link is.
- Test it in `command-menu.test.tsx` (groups and roles) or the page's own test (what it offers, as `instance-record.test.tsx` does).

**Shortcuts** live in `kit/shortcuts.tsx`: `shortcutOf()` decides what a key press means and `useShortcuts()` listens on the document, in the capture phase. ⌘K works everywhere, even in a field; Ctrl+K too, except in the web shell (`.xterm`) and a code editor (`.cm-editor`), which keep it. The single keys never fire while someone types (`typing()` in `kit/shell.tsx`: a field, contenteditable, the shell, an editor, an open dialog or menu). Keys in use: `G` then O, I, S, A or T, `C`, `/` (the list toolbar's), `[` (the shell's) and `?`.

To add a shortcut:

- **For a page action:** give the action a `shortcut`, a single letter (`C` on New instance and Add server). The listener runs the shown page's action with that key; menus and the command menu show it as a Tag-size hint (`Keys`), and the header's button gets `aria-keyshortcuts`. Use the same key for the same kind of action on every page.
- **To go somewhere:** add the second key to `goKeys`, its page to `goToPath`, and the keys to its entry in `goToEntries`.
- **Always** list it in `shortcutGroups`, which the `?` dialog shows, and test it in `shortcuts.test.tsx`.

## Sessions

New pages go in `src/app/(app)/`. `src/proxy.ts` sends a visitor without a session cookie to `/login?next=<page>`, and the login form returns there. It also shows `/setup` only while the API says setup is needed, and sends `/login` there in that case. These are optimistic checks; the API checks the session on every call.

In a server component, `getCurrentUser()` returns the user and their teams from `GET /auth/me`, and redirects to `/login` when the session is no longer valid. It reads the request, so with Cache Components it must run behind a `<Suspense>` boundary, as the sidebar's user menu does (`AppShell` waits for each slot behind its own boundary). It is asked once per request however many components call it.

**Team pages** live under `src/app/(app)/teams/[teamId]/`. Each starts with `getTeam(teamId)`, which returns the team with the user's role, or shows `not-found.tsx` when the user is not a member. Offer controls by `lib/roles.ts`, which mirrors the API's role table; the API stays the authority. The sidebar's team switcher and sections read the team from the URL, so a new team page needs no wiring; add it to the sections in `app-sidebar.tsx` if it belongs in the sidebar.

## Talking to the API

The browser only talks to the dashboard. `/api/<path>` is forwarded to `ZILL_API_URL` + `/<path>` with its method, query, body, status and headers, cookies included, so the session cookie belongs to the dashboard's origin. It sets `X-Forwarded-Host` itself, from the `Host` it was asked at: the API compares a change's `Origin` with it. `ZILL_API_URL` is read at run time, never at build time.

Call the API only through the typed client in `@/lib/api/client`:

- **Server components:** `serverApi((await cookies()).toString())` calls the API directly with the visitor's cookies.
- **Client components:** `api` calls the relative `/api`, so use it in effects and event handlers, not while rendering on the server.

Both return `{ data, error, response }` from `openapi-fetch`. Show a failed call's message with `apiErrorMessage(error)` from `@/lib/api/error-message`.

- **Changing data from a client component:** `useApiCall()` runs the call, keeps `pending` true through what follows, and gives the error to show. After a change, call `router.refresh()` so server components show the new state; it also updates the team switcher, which a plain navigation does not.
- **Event streams** (the web shell's output, `docs/api/web-shell.md`) are the one exception: the typed client cannot read them, so they are read with `EventSource` on `/api/<path>`. Check the path against the schema with `satisfies keyof paths`, as `instance-shell.tsx` does.

When `docs/api/openapi.json` changes, run `api:generate` and commit the new `schema.d.ts` with the work that needs it.

## Commands

`dc` is `docker compose -f compose.dev.yml`. Run `dc run --rm dev pnpm install` once after cloning and whenever a lockfile changes.

```sh
dc up -d web                                          # run on http://localhost:3000 with reload
dc logs -f web
dc run --rm dev pnpm --filter @zill/web lint
dc run --rm dev pnpm --filter @zill/web test
dc run --rm dev pnpm --filter @zill/web build
dc run --rm dev pnpm --filter @zill/web api:generate      # regenerate src/lib/api/schema.d.ts
dc run --rm dev sh -c 'cd apps/web && pnpm dlx shadcn@latest add <component>'
```

### End-to-end tests

Playwright runs in the `e2e` service against `http://web:3000`. The suite always starts from a fresh stack, so every run sees the same state:

```sh
dc down -v                          # delete the database, queue and keys; reset the test server
dc up -d --wait postgres redis testserver s3 cloudserver
dc up -d --wait cluster             # for e2e/cluster.spec.ts, which is skipped without it
dc up -d api web                    # the API migrates itself when it starts
dc run --rm e2e sh -c 'until curl -sf http://web:3000/api/health; do sleep 1; done'
dc run --rm e2e npx playwright test # or one file: npx playwright test e2e/<file>
```

The `until curl` line waits until the dashboard is up and reaches the API. `cloudserver` is the machine the fake Hetzner "creates" for `e2e/cloud-servers.spec.ts`; what its bootstrap installed stays, so before running that spec again on the same stack, give it a fresh one: `dc up -d --wait --force-recreate cloudserver`. The whole suite takes about 15 minutes on a fresh test server: its bootstrap (about 3), the first instance of Odoo 17.0 in `e2e/instances.spec.ts` (about 10), and the specs after it. A failed test keeps its trace in `test-results/`.

Every spec follows this state convention:

- **The `setup` project runs first.** `e2e/auth.setup.ts` completes `/setup` through the UI as the account in `e2e/test-user.ts`, creates its first team (`firstTeam`, "Ops"), and saves the logged-in state to `e2e/.auth/admin.json` (git-ignored).
- **Every other project depends on `setup`** and starts logged in as that account, the owner of that team. `/` opens the team used last in that browser (the team switcher remembers it in a cookie), or else the user's first team by name, so name other teams after "Ops" alphabetically. A spec that opened another team and then goes to `/` lands on that one. Specs that need more users create them through invites, as `e2e/teams.spec.ts` does.
- **Never log out of the shared session.** A spec that logs out first logs in on its own, in a context without the saved state (`test.use({ storageState: { cookies: [], origins: [] } })`), as `e2e/auth.spec.ts` does.
- **A second browser** is `browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })`. Without the empty state it inherits the project's and is logged in as the owner.
- **The test server** is reachable from the `e2e` service as `ubuntu@testserver` with the dev key. `e2e/helpers.ts` runs commands there (`onTestServer`), adds and bootstraps it through the UI (`addServer`, `trustAndBootstrap`), and adds a developer or an admin to a team (`newDeveloper`, `newMember`). Servers that specs bootstrap there stay for the rest of the run.
- **The fixture repository and Odoo:** `sampleAddons(...)` runs T-018's `sample-addons.sh` (`publish`, `authorize`, `commit`, `branch <name>`). `odoo(hostname, instanceId, password)` calls an instance's XML-RPC as `admin`, with the password New instance showed once, through the test server's Nginx, to create and count records and read system parameters.
- **One bootstrap at a time.** Two playbook runs on the test server at once fight over its package manager. A spec that bootstraps it besides `e2e/servers.spec.ts` runs in the `instances` Playwright project, which starts after `chromium` (see `playwright.config.ts`). The `monitor` project starts after `instances`, for the same reason; it also reads the readings of `web-1` from `e2e/servers.spec.ts`. `command-menu` (`e2e/command-menu.spec.ts`, ⌘K and the shortcuts) starts after `instances` too and only reads web-1 and shop. So does `submodule-keys` (`e2e/submodule-keys.spec.ts`), which adds two submodule keys, chooses one on shop's repository and deletes both, deploying nothing (with `ZILL_E2E_SCREENSHOTS` set, it photographs each at 1440 and 390). Then `devtools` and `instance` read shop, `production` makes it production and copies it into a new instance (`e2e/production.spec.ts`), `backups` adds the team's first backup storage, S3, then backs shop up, restores it, downloads its .dump and prepares and downloads Odoo's zip, finds the backup and the restore on shop's History beside its updates and opens their logs, backs shop's database up alone, and starts a new instance, shop-restored, from shop's full backup, follows it to Running and removes it, so the projects after it see the instances they did (with `ZILL_E2E_SCREENSHOTS` set, it photographs Back up now's choice, the Download dialog with the zip ready, History, the backup's log and New instance from a backup), `storages` adds a folder on shop's server, has shop back up there, has a backup the folder refuses fail and reads its log (with `ZILL_E2E_SCREENSHOTS` set, it photographs that log too), and removes the folder with its backups (`e2e/storages.spec.ts`), `settings` edits its odoo.conf and requirements.txt (`e2e/settings.spec.ts`), `domains` puts Ops on Let's Encrypt with T-083's fake certbot on the test server and adds, changes and removes shop's domains, leaving four (`e2e/domains.spec.ts`), `integrations` adds Ops' Cloudflare token (T-103's fake API and its zone `cf.zill.test`), gets shop a fifth domain, `shop.cf.zill.test`, its certificate through Cloudflare's DNS, and removes the token (`e2e/integrations.spec.ts`), `tools` reads shop's Database tab and log, stops and starts shop, checks that the removal dialog holds its longest label at 1440 and 390, and removes a new instance with the removal's boxes (`e2e/instance-tools.spec.ts`), `login-as` logs in to shop's Odoo through Log in as… as admin and as the demo user, each new tab landing in its `/web` (its project alone maps `shop.zill.test` to the test server and accepts its certificate), and checks that a developer sees it neither in the header nor in ⌘K, and that watch, whose last update failed, has it disabled with its reason (`e2e/login-as.spec.ts`), `cloud` connects Ops to T-109's fake Hetzner and DigitalOcean with their dev tokens, creates a server at Hetzner from Add server, follows its creation and a real bootstrap on `cloudserver` (never the test server) to Ready, deletes it with its machine and removes both tokens, leaving Ops as it was but for Activity (`e2e/cloud-servers.spec.ts`), `cluster`, in a team of its own, adds the cluster Zillsh runs in, creates an instance there, opens it, reads and searches its log, types in its shell, sees its metrics and sizes, reads a caught message, logs in to its Odoo, gives it domains, backs it up, restores, stops, starts and removes it, then removes the cluster, on the `cluster` service, skipped when that isn't running (`e2e/cluster.spec.ts`; with `ZILL_E2E_SCREENSHOTS` set, it photographs each at 1440 and 390), and the `layout` project, last, walks every page on what they all leave (`e2e/layout.spec.ts`; the pages are in `e2e/pages.ts`). The `screenshots` project photographs the same pages in light and dark at 1440×900, the Instances list at 768 and 390, the command menu and the shortcuts dialog open, and the top bar's bell and user menu open, for a design review; it is skipped unless `ZILL_E2E_SCREENSHOTS` names a folder under `test-results/`, so run it alone after the suite, while its data is there: `dc run --rm -e ZILL_E2E_SCREENSHOTS=T-076 e2e npx playwright test --project screenshots --no-deps`.
- **A spec that needs its own notifications or settings** creates a team of its own, named after "Ops" alphabetically, as `e2e/monitoring.spec.ts` does.
- **A deployed instance** comes from `e2e/instances.spec.ts`, which creates "shop" (17.0, demo data) in the `instances` project, deploys the fixture's `main` into it, and saves its id, path, host name and admin password to `e2e/.auth/instance-shop.json` (git-ignored): `sharedInstance("shop")` reads it. Specs that need it run in a project after `instances` and open it from its row on the Instances list, as `e2e/instance.spec.ts` does.

Writing specs against this app:

- **Locate with `getByRole`.** Next.js keeps pages you navigated away from in the DOM, hidden. `getByRole` skips hidden elements; `getByLabel` and `getByText` do not, and may match the hidden copy, so add `.filter({ visible: true })` to them, as for password fields, which have no role: `getByLabel("Password", { exact: true }).filter({ visible: true })`.
- **After a client-side navigation, wait for the new page** (its heading) before typing: until it renders, the old page's fields are still showing.
- A test may take 60 seconds and `expect` waits 30, because `next dev` compiles a page on its first visit, slowly when other stacks share the machine.

A new dependency with an install script stops `pnpm install` until it is approved or denied in `pnpm-workspace.yaml`. That file belongs to the platform area: say so in your Notes.

## Managed by Next.js

`next dev` adds the blocks below to this file if they are missing. Keep them verbatim, so the file stays unchanged.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
