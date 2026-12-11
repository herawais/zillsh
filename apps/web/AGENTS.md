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
- **Themes:** light, dark and system, through `next-themes`. Style with Tailwind's `dark:` variant and the CSS variables in `globals.css`; never hard-code colors.
- **Statuses** are a glyph and a word, without a tinted pill (`StatusPill` in `kit/status-pill.tsx`): each kind of status has a glyph of its own shape (filled, turning, queued, failed, unreachable, attention, hollow), so none depends on color. Where a word has no room (the sidebar's Servers), `StatusGlyph` shows the glyph alone, named by the word. Anything else that is good or bad uses the `status-good`, `status-warning` and `status-critical` tokens. Tags (Production, the edition) keep their tinted surfaces.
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
   │  │  └─ teams/       /teams (the teams list), /teams/new, and /teams/[teamId]/ with instances/ (the list, new, and each instance's tabs), servers/, activity/ and settings/ (General, Members, Backup storage, Notifications)
   │  ├─ (auth)/         /login, /setup and /invite/[token], narrow and centered on Rail, without the sidebar
   │  └─ api/[...path]/  forwards /api/<path> to the API
   ├─ components/
   │  ├─ app-sidebar.tsx  the shell (AppShell) and its sidebar: team-switcher.tsx, the team's sections with their counts, Settings and the collapse button
   │  ├─ top-bar.tsx     the top bar beside the sidebar: the menu button below 1024px, the search field, then the live slot, the bell and user-menu.tsx's avatar
   │  ├─ command-menu.tsx  ⌘K's command menu and the keyboard shortcuts' listener and dialog (see Commands and shortcuts)
   │  ├─ kit/            the layout kit: shell.tsx (the sidebar's state, the menu's and the shortcuts dialog's), commands.tsx (the page's actions for ⌘K), shortcuts.tsx (the keys, the `?` dialog), templates, the page bar and record header, lists, forms, menus, dialogs, status glyphs, tags, the stat strip and panels; CodeEditor and DiffView, on CodeMirror 6
   │  ├─ notification-bell.tsx  the top bar's bell: the current team's notifications
   │  ├─ instances-list.tsx  the Instances list, as rows or as instance-card.tsx cards (`?view=cards`); instances-view-switch.tsx is the page bar's switch
   │  ├─ new-instance.tsx  New instance; admin-password-dialog.tsx shows the admin login once
   │  ├─ instance-record.tsx  an instance's page bar, record header, "⋯" menu and tabs; each tab is a page under instances/[instanceId]/, its content an instance-*.tsx
   │  ├─ update-now.tsx  Update now and its upgrade-choice.tsx; copy-database-dialog.tsx and remove-instance-dialog.tsx are the "⋯" menu's
   │  ├─ instance-repositories.tsx  the Repositories tab, ordered, with attach-repository-dialog.tsx
   │  ├─ updates-list.tsx  the Updates tab's list; update-view.tsx one update, its commits and log
   │  ├─ metrics.tsx     server and instance charts, and an instance Overview's CPU line
   │  ├─ team-overview.tsx  the team's Overview, a dashboard: the stat strip, overview-charts.tsx, attention, activity, production cards
   │  ├─ backups-list.tsx  an instance's backups, with backup-controls.tsx
   │  ├─ instance-settings.tsx  the Settings tab: instance-general.tsx, then a settings-file.tsx each for odoo.conf and requirements.txt, with settings-history.tsx
   │  ├─ notification-settings.tsx  the team's Settings → Notifications: its destinations, added and edited in destination-dialog.tsx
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

The owner's hard rule: the same thing is always in the same place, so every page has the same structure. Pages are composed from the kit in `src/components/kit/`. A `page.tsx` or `layout.tsx` under `src/app/` imports kit templates and organisms and feature components, never an atom from `components/ui/`: lint refuses it. The design is in [the compact dashboard's design](../../docs/superpowers/specs/2026-12-11-compact-dashboard-design.md). `e2e/layout.spec.ts` walks every page and checks the positions below.

- **The shell** (`AppShell` in `app-sidebar.tsx`, around every page with a session): the sidebar on the left, full height, and beside it the content area (`ShellContent`): the top bar, then the page's `main`.
  - **the sidebar,** an `<aside>` named "Sidebar", 224px on Rail with a Line at its edge, sticky and full height: the team switcher (the Zillsh mark and the team's name, or "Zillsh" outside a team) in a 44px row with a Line under it, then Overview, Instances and Servers with their counts (Servers with a red glyph when one has failed or is unreachable), Activity, and at the foot Settings, then the collapse button
  - **the top bar** (`TopBar` in `top-bar.tsx`), the page's banner, named "Top bar": 44px, sticky at the top, Paper with a Line under it and no shadow, from the sidebar's edge to the window's. Its Line continues the one under the team switcher's row. At its start, below 1024px only, the menu button; in the middle of the content area, the search field, which opens the command menu (`⌘K`): 28px tall, up to 480px wide, and below 768px a 28px search icon button; at its end, 24px in like every band, Live, the bell with its unread count, then the user's 28px avatar, which opens the user menu, all on one 28px line. Outside a team only the avatar shows there.
  - outside a team (the teams list, New team) it is the same, without the team's sections
  - from 1024px the sidebar collapses to 48px of icons with tooltips, with `[` or its button, and the top bar starts at its new edge; `zill_sidebar` keeps the choice and `lib/sidebar.ts`'s script applies it before the first paint, through `<html data-sidebar>` and Tailwind's `collapsed:` variant
  - below 1024px the sidebar is hidden; the top bar's menu button opens it as a sheet over the page, which is inert meanwhile, the top bar with it; Escape, the backdrop or a navigation closes it, and focus goes back to the button
  - `/login`, `/setup` and `/invite/…` have no sidebar and no top bar: a narrow column centered on Rail
- **Bands, edge to edge:** `main` has no padding of its own. The content area sets `--inset` (24px, 16px below 768px), which the top bar shares; every band bleeds to the content's edges with `-mx-(--inset)` and insets its content with `px-(--inset)`, so its Lines run edge to edge and the crumb, a list's first column and a form's section titles share one left line. The bands: the page bar, the record header, the toolbar, the list, form sections, the footer, the stat strip and a page message. Other content (panels, cards, a tab's own layout) goes in a `PageContent`, 24px from the bands above and below.
- **Full width** (decision 0004, point 13, as amended by M15): content spans the window beside the sidebar. No element inside `main` has a narrower `max-width`, except text cut short with an ellipsis. Dialogs, menus and popovers keep their own sizes. Loading skeletons are full width too.
- **The page bar** (`PageBar`), exactly one per page, directly under the top bar: 44px, sticky just under it (`top-11`), Paper with a Line under it. On the left the breadcrumb, without the team (the sidebar shows it); its last crumb is the page's title at Emphasis, the ones before it Ink 2 links. On the right, all 28px: a control of the page's own (the Instances view switch), the secondary actions, the one primary action, then "⋯". Its last action ends at the content's right padding, under the top bar's avatar. The record header under it scrolls away.
- **Templates:**
  - a list is a `ListPage`: the bar's crumb is the page's only title (its h1), then the toolbar, then the list, with no description line
  - a record (an instance, a server) is a `RecordPage`, in the record's `layout.tsx`: the bar, then a `RecordHeader` that scrolls away: the name at Title (the h1) with its pills, a properties line in Small, Ink 2 (each property an icon and a value, 16px apart, never middle dots), then its tabs
  - Team settings is a `RecordPage` without a record header: the crumb "Settings" is its h1, its tabs under the bar
  - a form page (New team, New instance, Add server) is a `FormPage`: the bar, then a short intro (`PageIntro`: a Title and one line in Small, Ink 2), then `FormSection`s and the `FormFooter`; Settings ends with a `DangerZone`
- **Forms and settings are two-column sections** (`FormSection`):
  - from `lg`, the section's title (Emphasis) and a one- or two-line description (Small, Ink 2) take the left third, and its fields the right two thirds, on the page, without a panel; below `lg` they stack
  - sections follow each other separated by a Line, with 24px above and below
  - fields take the column's width; short related fields (soft and hard memory) may sit two to a row
  - the `FormFooter` is a 44px band, sticky at the bottom of the content while its form has changes, its buttons at the right; on an instance's Settings tab it shows only once its form has changes (`onlyWhenDirty`); `FormNote` is the same band for a note in place of the footer
  - the `DangerZone` is the last section: "Danger zone" on the left, a red-bordered box on the right, the one box in a form, since it carries meaning
  - only a side-by-side diff (`DiffView`) may span the content width: its section is `wide`, the title above
- **Delete and remove** appear only as the last, red item of a "⋯" menu (`destructive: true`), in a `DangerZone`, or in a `ConfirmDialog`, never as a button beside other actions.
- **Lists:**
  - a page has one primary list (`DataList`, or `CardGrid` for cards, `data-list="primary"`), under a `ListToolbar` directly under the bar or the tabs: a 40px band with the 28px search first, then filters as 28px menus, then the count, or on a paginated list the pager at its right end; "/" focuses the search
  - a `DataList` runs edge to edge with no box: a 32px header on Rail, 36px rows with a Line between them, its first and last cells inset; no cell wraps, so a row is always one line (put a second value beside the first, not under it); a wide list scrolls sideways inside itself, never the page
  - a record's tab may add secondary lists (pending invites on Members): `kind="secondary"`, under a `ListHeading` with their count instead of a toolbar
  - a row opens its record, and its own actions are in a "⋯" at its end, shown on hover and on keyboard focus
  - empty, loading and error states are a centered 120px block inside the list (`EmptyState`), never bare text; a page that is all message (not found, not allowed) uses `PageMessage`
  - cards (the Instances cards view, the Overview's production instances) are Paper with a Line border, 8px corners, 12px padding and no shadow
- **The Instances list** shows as a list by default; Cards is the option (`?view=cards`). The page bar's two-icon switch changes it and `zill_instances_view` keeps the last choice; a `?view=` in the URL wins over it.
- **Paginated lists** (25 a page, the page in `?page=`, search and filters on the server): the teams list (`/teams`), Instances (both views), Servers, an instance's Updates and Backups, the team's Activity, Members, a server's runs. Not paginated: an instance's Repositories (a short ordered list), the bell, and an Overview's activity feed.
- **Record tabs** (`RecordTabs`): 32px links, weight 500, a 2px Ink underline on the current one, with `aria-current="page"`; the overview first, Settings last.
- **The Overview:** a `StatStrip` of five `Stat`s side by side, separated by Lines, with no cards (value, label, then the note line, colored only when bad); charts and lists in `Panel`s (a Line border, 8px corners, a 14px title); Needs attention and Recent activity are 36px rows (`panelRows`, `panelRow`).
- **Forms:** labels above the fields, help text below, errors under their field. The footer reads "Unsaved changes", then Cancel, then Save (or "Create …") on the right, enabled once something changed; `⌘S`/`Ctrl+S` saves. Dialogs end the same way, with right-aligned 28px buttons.
- **Something the kit lacks** is added to `src/components/kit/` with a test, rather than placed in a page by hand.

## Commands and shortcuts

**The command menu** (`CommandMenu` in `components/command-menu.tsx`, in the shell's `commandMenu` slot) opens with ⌘K, Ctrl+K or the top bar's search field. It is a cmdk combobox in a 640px dialog (`ui/command.tsx`). Its groups, in this order, each left out when nothing matches: **Actions** (the shown page's), **Go to** (the team's pages, then New instance and Add server for the roles allowed), **Instances** and **Servers** (the list endpoints' `q`, 150ms after the last key, at most 8 and 5), **Teams** (the user's others). Choosing a page navigates at once; a button's handler runs once the menu has closed, so a dialog it opens returns focus properly.

**A page's actions are its page bar's.** `PageBar` offers its secondary actions, primary action and "⋯" menu to the menu through `usePageActions` (`kit/commands.tsx`), so a command runs exactly what its button runs, with the same label and the same role checks. Next.js's hidden pages run no effects, so their actions leave with them.

To add a command:

- **A button of a page:** put it in the page bar (`actions.secondary`, `primary` or `menu`). That is all: the menu offers it. Give it an `icon` (lucide), which menus and the menu show; the bar's buttons don't.
- **A control that is not in the bar** (an instance's Open shell is its Shell tab): call `usePageActions([...])` in the page's client component, with the same `href` or handler and the same role check as the control. A command never exists without its control.
- **A page of the team:** add it to `goToEntries` in `command-menu.tsx`, filtered by `lib/roles.ts` as the page's link is.
- Test it in `command-menu.test.tsx` (groups and roles) or the page's own test (what it offers, as `instance-record.test.tsx` does).

**Shortcuts** live in `kit/shortcuts.tsx`: `shortcutOf()` decides what a key press means and `useShortcuts()` listens on the document, in the capture phase. ⌘K works everywhere, even in a field; Ctrl+K too, except in the web shell (`.xterm`) and a code editor (`.cm-editor`), which keep it. The single keys never fire while someone types (`typing()` in `kit/shell.tsx`: a field, contenteditable, the shell, an editor, an open dialog or menu). Keys in use: `G` then O, I, S, A or T, `C`, `/` (the list toolbar's), `[` (the shell's) and `?`.

To add a shortcut:

- **For a page action:** give the action a `shortcut`, a single letter (`C` on New instance and Add server). The listener runs the shown page's action with that key; menus and the command menu show it as a Tag-size hint (`Keys`), and the bar's button gets `aria-keyshortcuts`. Use the same key for the same kind of action on every page.
- **To go somewhere:** add the second key to `goKeys`, its page to `goToPath`, and the keys to its entry in `goToEntries`.
- **Always** list it in `shortcutGroups`, which the `?` dialog shows, and test it in `shortcuts.test.tsx`.

## Sessions

New pages go in `src/app/(app)/`. `src/proxy.ts` sends a visitor without a session cookie to `/login?next=<page>`, and the login form returns there. It also shows `/setup` only while the API says setup is needed, and sends `/login` there in that case. These are optimistic checks; the API checks the session on every call.

In a server component, `getCurrentUser()` returns the user and their teams from `GET /auth/me`, and redirects to `/login` when the session is no longer valid. It reads the request, so with Cache Components it must run behind a `<Suspense>` boundary, as the sidebar's user menu does (`AppShell` waits for each slot behind its own boundary). It is asked once per request however many components call it.

**Team pages** live under `src/app/(app)/teams/[teamId]/`. Each starts with `getTeam(teamId)`, which returns the team with the user's role, or shows `not-found.tsx` when the user is not a member. Offer controls by `lib/roles.ts`, which mirrors the API's role table; the API stays the authority. The sidebar's team switcher and sections read the team from the URL, so a new team page needs no wiring; add it to the sections in `app-sidebar.tsx` if it belongs in the sidebar.

## Talking to the API

The browser only talks to the dashboard. `/api/<path>` is forwarded to `ZILL_API_URL` + `/<path>` with its method, query, body, status and headers, cookies included, so the session cookie belongs to the dashboard's origin. `ZILL_API_URL` is read at run time, never at build time.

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
dc up -d --wait postgres redis testserver s3
dc up -d api web                    # the API migrates itself when it starts
dc run --rm e2e sh -c 'until curl -sf http://web:3000/api/health; do sleep 1; done'
dc run --rm e2e npx playwright test # or one file: npx playwright test e2e/<file>
```

The `until curl` line waits until the dashboard is up and reaches the API. The whole suite takes about 15 minutes on a fresh test server: its bootstrap (about 3), the first instance of Odoo 17.0 in `e2e/instances.spec.ts` (about 10), and the specs after it. A failed test keeps its trace in `test-results/`.

Every spec follows this state convention:

- **The `setup` project runs first.** `e2e/auth.setup.ts` completes `/setup` through the UI as the account in `e2e/test-user.ts`, creates its first team (`firstTeam`, "Ops"), and saves the logged-in state to `e2e/.auth/admin.json` (git-ignored).
- **Every other project depends on `setup`** and starts logged in as that account, the owner of that team. `/` opens the team used last in that browser (the team switcher remembers it in a cookie), or else the user's first team by name, so name other teams after "Ops" alphabetically. A spec that opened another team and then goes to `/` lands on that one. Specs that need more users create them through invites, as `e2e/teams.spec.ts` does.
- **Never log out of the shared session.** A spec that logs out first logs in on its own, in a context without the saved state (`test.use({ storageState: { cookies: [], origins: [] } })`), as `e2e/auth.spec.ts` does.
- **A second browser** is `browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })`. Without the empty state it inherits the project's and is logged in as the owner.
- **The test server** is reachable from the `e2e` service as `ubuntu@testserver` with the dev key. `e2e/helpers.ts` runs commands there (`onTestServer`), adds and bootstraps it through the UI (`addServer`, `trustAndBootstrap`), and adds a developer or an admin to a team (`newDeveloper`, `newMember`). Servers that specs bootstrap there stay for the rest of the run.
- **The fixture repository and Odoo:** `sampleAddons(...)` runs T-018's `sample-addons.sh` (`publish`, `authorize`, `commit`, `branch <name>`). `odoo(hostname, instanceId, password)` calls an instance's XML-RPC as `admin`, with the password New instance showed once, through the test server's Nginx, to create and count records and read system parameters.
- **One bootstrap at a time.** Two playbook runs on the test server at once fight over its package manager. A spec that bootstraps it besides `e2e/servers.spec.ts` runs in the `instances` Playwright project, which starts after `chromium` (see `playwright.config.ts`). The `monitor` project starts after `instances`, for the same reason; it also reads the readings of `web-1` from `e2e/servers.spec.ts`. `command-menu` (`e2e/command-menu.spec.ts`, ⌘K and the shortcuts) starts after `instances` too and only reads web-1 and shop. Then `devtools` and `instance` read shop, `production` makes it production and copies it into a new instance (`e2e/production.spec.ts`), `backups` backs it up and restores it, `settings` edits its odoo.conf and requirements.txt (`e2e/settings.spec.ts`), and the `layout` project, last, walks every page on what they all leave (`e2e/layout.spec.ts`; the pages are in `e2e/pages.ts`). The `screenshots` project photographs the same pages in light and dark at 1440×900, the Instances list at 768 and 390, the command menu and the shortcuts dialog open, and the top bar's bell and user menu open, for a design review; it is skipped unless `ZILL_E2E_SCREENSHOTS` names a folder under `test-results/`, so run it alone after the suite, while its data is there: `dc run --rm -e ZILL_E2E_SCREENSHOTS=T-076 e2e npx playwright test --project screenshots --no-deps`.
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
