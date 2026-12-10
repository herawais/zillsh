# Heroku-style dashboard with live updates

Status: draft for the owner's approval. Mockups: [Zillsh dashboard: Heroku-style mockups](https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT), four screens: the project pipeline, an instance's overview with its "⋯" menu open, the Servers list page, and the project Settings form with its danger zone. Where a mockup and this text differ, the text wins (for example the building card's bar is indeterminate).

## Intent

The owner wants Zillsh's dashboard to be **simple and clean, in Heroku's style**, and **live**: what happens on a server shows up in the open page without a reload. v1 works but its pages are plain, and anything that changes needs a refresh or a short poll.

Success: someone pushes to a branch and, with the project open, watches its card go from Building to Running, sees a toast when it's done, and finds it in the activity feed, all without touching the page.

## Goals

1. **Project page as a pipeline:** one column per stage (Development, Staging, Production) with a card per branch, as in the mockup.
2. **Instance page with Heroku-style tabs and an Overview:** Overview, Builds, Logs, Mail, Shell, Metrics, Backups, Settings, where tabs a user may not use stay hidden (Mail on production; Shell for developers on production).
3. **An activity feed:** per instance (on its Overview), per project (a tab), and per team (the "Activity" link in the header).
4. **Live updates everywhere:** statuses, cards, activity, notifications and the header's Live indicator update in place, and a toast announces finished builds, backups and restores.
5. **One visual language** across every page: the header, typography, colors, cards and status pills of the mockups.
6. **The same thing is always in the same place (the owner's hard rule).** As in Odoo or NetSuite, people build a memory of where save, edit, delete, search, forms and lists are. Every screen is composed from one small set of templates (below), so nothing is placed by hand.

## Non-goals

- A canvas of services as in Railway (the owner chose Heroku's style over it).
- Drag and drop between stage columns. Stages still change through each branch's menu (T-027), which also asks for the typed name where production is involved.
- WebSockets, or pushing log text. Build logs and the instance Log tab keep polling (1 and 2 seconds) while open; only the "something changed" signal is pushed.
- A mobile app. Pages stay responsive, as today.

## Anti-goals (a failure even if it technically works)

- A live update that loses what the user was doing: typed text, an open dialog or menu, the scroll position, or a running shell.
- Flicker or a full-page reload on every event.
- Any event from another team reaching a user, or an event carrying a secret or log text.
- Live updates that stop after a dropped connection until the user reloads.
- A progress bar that pretends to know how far a build is.

## Constraints

- Next.js App Router, shadcn/ui on Base UI, next-themes (light and dark), as the dashboard uses today. The mockups are light; dark mode keeps working with the same tokens.
- The web area reads the API only through `docs/api/openapi.json` and the stream docs under `docs/api/` (AGENTS.md, Contracts).
- The browser only ever talks to the dashboard's origin; `/api/*` forwards to the API and already streams without buffering (the web shell's stream uses it) and passes the browser's disconnect upstream (T-036).
- Docker Compose only, and the security rules in AGENTS.md: every query and every event is scoped to the user's team.
- One API process today, but the design must not break when there are several: events cross processes through Redis, which Zillsh already runs for BullMQ.

## Approaches considered

| | How | Verdict |
|---|---|---|
| **A. Server-sent events per team, fanned out through Redis** | One `text/event-stream` per open tab; the API publishes small events to a Redis channel per team; each stream relays its team's channel | **Chosen.** One-way is all we need, it rides the existing `/api` forwarding, and reconnecting with `Last-Event-ID` replays what was missed |
| B. WebSockets | A socket server beside the API | Two-way channel nobody needs; a second protocol through the forwarding; more to secure |
| C. Faster polling | Every page polls every 2 to 5 seconds | Not live, and it multiplies requests with every open tab |

## Design

### Layout system (hard rule)

Every screen is composed from the same parts, in atomic design's levels:

| Level | Parts, built once in `apps/web/src/components/` |
|---|---|
| Atoms | Button (primary, secondary, danger), input, select, checkbox, status pill, stage pill, icon, avatar |
| Molecules | Field (label above, input, help text, error below), search box, action bar, "⋯" menu, confirm dialog |
| Organisms | Page header, list toolbar (with its pager), data list (table or cards), record tabs, form section, form footer, danger zone, activity feed, card |
| Templates | **List page**, **Record page** (tabs), **Form** (a page, a tab or a dialog), **Settings** (form sections and a danger zone) |

Positions that never change:

- **Page header, on every page:**
  - the breadcrumb at top left
  - the title, then status and stage pills, below it on the left
  - **actions on the right:** secondary actions, then the **primary action rightmost**, then a **"⋯" menu** when the page has more actions
- **Delete and remove** are never a standalone button beside other actions. They are the **last item of a "⋯" menu**, in red, and they appear again in the **Danger zone** at the bottom of the record's Settings. Both open the same confirm dialog, which asks for the typed name where T-027 and T-032 already do.
- **Search** is the first control of the list toolbar, directly under the header (or under the tabs), on the left, with filters beside it and the count on the right. "/" focuses it.
- **Lists:**
  - clicking a row or card opens the record
  - its own actions sit in a "⋯" at the end of the row, or in the top right of the card
  - empty, loading and error states appear in the list's own area
- **Pagination** (owner's addition):
  - Paginated lists show a **pager at the right end of the list toolbar**, Odoo-style: "1–25 of 132 ‹ ›". It takes the count's place, and it's always shown on a paginated list, with disabled arrows on a single page, so it never moves.
  - 25 rows per page. The page is in the URL (`?page=2`), so reload, Back and shared links keep it.
  - Search and filters run on the server and return to page 1.
  - **Paginated:** Projects, Servers, Builds and Backups (project and instance), the team's Activity, Members and invites, a server's runs.
  - **Not paginated:** the pipeline (every branch by stage), the notification bell (latest 100), and an Overview's activity feed (latest 10, with "View all" opening the team's Activity filtered to it).
- **Record pages:** tabs directly under the header, the first always the record's overview (Overview; for a project, its Pipeline), the last always Settings.
  - Each tab is its own URL, a link with `aria-current="page"` (my call), so a tab can be linked to and reloaded.
  - The team is a record too: the header's Settings opens it, with the tabs General, Members, Backup storage and Notifications. Members moves there from its own page.
- **Forms:**
  - **Width rule replaced:** [decision 0004](../../decisions/0004-instances-first.md), point 13, replaced "one column at most 720px wide" below on 2026-12-10. Every page is full width, and forms are two-column sections, as `apps/web/AGENTS.md`'s "Page layout" says.
  - one column at most 720px wide, labels above the fields, help text below them, errors under the field they belong to
  - the footer always reads **Cancel, then Save on the right**, in pages, tabs and dialogs alike
  - Save is enabled only when something changed, and the footer says "Unsaved changes" on its left
  - leaving with unsaved changes asks first
  - `⌘S`/`Ctrl+S` saves the open form
- **Dialogs:** the title at top, the footer as in forms (Cancel, then the confirming action on the right). A destructive dialog's confirming button is red.

**Enforced:** a page file under `apps/web/src/app/` composes templates and organisms only. A lint rule (`no-restricted-imports`) refuses imports of atoms (`components/ui/*`) from page files. The web area's brief states the positions above, and a Playwright check walks every page and asserts one page header, at most one primary action, and no delete or remove button outside a "⋯" menu, a danger zone or a confirm dialog.

### Activity: one record per thing that happened

A new **Activity** entity (api area), one row per event worth showing a person, written at the moment it happens:

- Fields: id (a growing sequence, also the stream's event id), team, kind, project, branch, instance and server where they apply, a **related instance** (another instance the event touched: a staging build that copied production names production here), actor, a short message, a link, created at.
- **Actor:** the user who did it, or who queued the job whose outcome this is (the run's `created_by`); null for pushes, the schedule and alerts.
- **Which rows each feed shows** (my call):
  - **an instance's:** rows of that instance, rows naming it as the related instance (so production shows "staging copied this database"), and server-level rows of its server (unreachable, recovered, disk and memory alerts, which T-038 raises per server)
  - **a project's:** rows of the project and server-level rows of its server
  - **the team's:** everything
- Kinds, with where they are written:
  - **Builds:** queued (api), started, succeeded, failed (engine). A push's build names the commit.
  - **Instances:** removal queued (api), removed or removal failed (engine).
  - **Stages:** changed (api), with the actor.
  - **Backups:** queued (api), succeeded or failed (engine). **Restores:** queued (api), succeeded or failed (engine).
  - **Servers:** bootstrap queued (api), succeeded or failed (engine); unreachable and recovered (from T-038's alerts).
  - **Alerts:** raised and resolved (T-038's notifications).
  - **Members:** joined or removed (api).
- Kept 90 days, pruned by the daily job that already prunes metrics.
- `ActivityService.record(...)` inserts the row and publishes it (below). The engine calls it the same way it calls `AlertsService` today.
- Read with `GET /teams/:teamId/activity?projectId=&instanceId=&before=<id>&limit=50`, newest first, visible to every member of the team.

Notifications (T-038) stay as they are. They are the alerts a person must not miss and carry read state. Activity is the history of everything, and alerts appear in both.

### The live stream

- `GET /teams/:teamId/events` (TeamGuard), `text/event-stream`. Each event is `id: <activity id>`, `event: activity`, and `data:` the activity row as the activity endpoint returns it, plus the ids of what it touched.
- **Changes that aren't history** also need a push: an instance's status or a build's current step. They go out as `event: changed` with `data: {"kind": "instance" | "build" | "server" | "backup" | "notification", "id": "…", "projectId": "…"}`, carrying no id, because they're not replayed.
- **Reconnecting:** the browser's `EventSource` sends `Last-Event-ID`. The stream first sends every activity row after it (at most 500; beyond that, one `event: reset` tells the page to reload its data), then live events. `changed` events missed while disconnected need no replay, because the page reloads its data once on reconnect.
- **Fan-out:** `ActivityService` and a small `LiveEvents` publisher put each event on the Redis channel `zill:team:<teamId>`. Every open stream of that team relays it. Each stream has its own subscriber connection, and the API caps open streams per user (10) and in all (1,000).
- **Membership:** a stream re-checks the membership every 60 seconds and closes when it's gone. Removing a member also publishes a `changed` event that makes that member's open streams check at once.
- **No secrets, no log text:** an event carries ids, kinds, statuses and the short message. Everything else the page fetches through the normal endpoints, so the existing team checks apply.
- **Heartbeat:** a comment line every 15 seconds keeps proxies from closing the stream.
- The format is a new contract doc, `docs/api/events.md`, written by the api area (the endpoint's owner) and read by the web area.

### Data the new pages need (api)

- **On each branch in the project response:** its instance's status; the latest build's commit, message, status and timestamps; `database` (T-027's addition); and, while a build runs, `currentStep`, the name of the latest playbook task in the run's log ("Install the Python packages of Odoo and the repository").
- **For production and staging cards:** the instance's latest memory reading, its memory limit (2 GB, the unit's `MemoryMax` from open decision 19, since T-037 doesn't collect it), and the time of the last successful backup.
- **On the instance:** its server name, Odoo and Python versions, database name, and the same latest metrics. The Overview's CPU line uses T-038's metrics endpoint.

### Dashboard (web)

- **Live layer:** a provider in the team layout opens one `EventSource` to `/api/teams/:teamId/events` per **visible** tab (my call).
  - A hidden tab closes its stream, and on becoming visible it reconnects with `Last-Event-ID` and refreshes once.
  - **Why:** over plain HTTP/1.1 (the dev stack, and a plain-HTTP install per open decision 14), a browser allows 6 connections per origin. One stream per open tab, plus a web shell's stream, would use them up and stall every request, shells included.
  - Hidden tabs miss only toasts nobody would see. Production installs behind an HTTPS proxy usually speak HTTP/2, where the limit doesn't apply.
  - On `activity` and `changed` events it asks the current page to refresh its data. This is `router.refresh()`, debounced to at most once a second, which keeps client state such as typed text, open dialogs and shells. Components that load their own data (the bell, the activity feed) subscribe to the events they care about.
  - On reconnect, or on `reset`, it refreshes once.
  - It shows its state in the header: a green pulsing **Live** dot while connected, grey **Reconnecting** while not.
  - It replaces today's `AutoRefresh` polling and the bell's 30-second poll.
- **Toasts:** a build that succeeded or failed, a finished backup or restore, and an alert, each with a link to it.
  - They come only from this team's events, at most three on screen.
  - They fire for every outcome, including jobs the user started in this tab: "the build I started finished" is the toast people want most.
  - The immediate echo of a click (queued, stage changed) never toasts. It isn't a toast kind; the page simply updates.
- **Header:** the Zillsh mark and the links Projects, Servers, Activity and Settings on the left; the Live indicator, the team switcher (moved here by the owner), the notification bell and the user menu on the right.
- **Project page (Pipeline tab):** as the mockup.
  - Columns Development, Staging and Production, each with a one-line description of what a build does to the database there.
  - Each card has the branch name (linking to its instance), a status pill with text and color, the commit, when it was deployed and how long it took, and "Open Odoo" or "View log".
  - A building card shows an **indeterminate** bar and `currentStep` (anti-goal: no fake percentage).
  - A staging card built by copying shows "Copied from production N min ago".
  - The production card adds memory and the last backup.
  - The branch menu (T-027) moves onto each card.
  - The other project tabs are Builds (today's list), Backups (the project's backups), Activity, and Settings (deploy key, webhook, removal).
- **Instance page:** as the mockup.
  - The header has the branch name, a stage pill, a status pill, the URL, and the Deploy and Open Odoo buttons.
  - Tabs: Overview (new), Builds (this branch's builds), Logs, Mail, Shell, Metrics and Backups (today's T-036, T-039 and T-032 content), and Settings (stage and removal).
  - Overview has the current build, Resources (server, versions, database, a memory bar, a CPU line), a Backups summary with "Back up now", and the instance's Activity on the right.
- **Team Activity page:** the team's feed with filters by project and kind, loading older entries as you scroll.
- **Look:**
  - Inter for text and JetBrains Mono for commits and code, through `next/font` (replacing Geist).
  - A neutral grey ground and white surfaces with 1px borders and 12px radii.
  - **One accent, indigo `#4338CA`,** as the shadcn `--primary` token, plus a dark-mode pair.
  - Status colors as in the mockup, always with text and never color alone: green Running/Succeeded, amber Building, red Failed, grey otherwise.
  - Servers, Members, Settings and the auth pages are rebuilt on the same templates: the Servers list as a List page (search, table, row "⋯"), team and project settings as Settings templates, members and invites as a List page.

## Security

- The stream is a team route behind TeamGuard. Events go out only on the team's own channel, and a stream relays only its own team's channel.
- No event carries a secret, a key or log text. The activity message is built from names already visible to every member (branch, project, server, commit subject).
- The stream re-checks membership every 60 seconds, and at once when a member is removed.
- The caps on open streams bound what one user or all users can hold open.
- Webhooks, the shell and the API's other rules are unchanged.

## Testing (acceptance shape for the tasks)

- **API:**
  - Another team's member never receives an event.
  - A reconnect with `Last-Event-ID` receives exactly the missed activity, in order.
  - More than 500 missed rows produce `reset`.
  - A removed member's stream closes.
  - Activity is recorded for each kind above.
  - Pruning keeps 90 days.
- **Engine:** the transitions above record activity and publish `changed`. A real deploy against the test server produces queued, started and succeeded, in that order.
- **Web (Playwright, fresh stack):**
  - With the project page open, a build started from another browser context moves its card from Building to Running and shows a toast, without a navigation.
  - Text typed in an open dialog survives an incoming event.
  - Stopping the API's stream shows Reconnecting, and restarting it returns to Live and catches up.
  - Every page passes the layout check above: one page header, at most one primary action, and destructive actions only in "⋯" menus, danger zones and confirm dialogs.
  - Every v1 end-to-end criterion is still proven. Specs may be rewritten for the new layout (cards instead of the branch table, link tabs, Members under team Settings), but none of the behavior they check may be dropped.

## Decided here (owner may still correct)

- Server-sent events through Redis, not WebSockets.
- Logs keep polling while open.
- Activity is a new table, separate from notifications.
- Indigo `#4338CA` as the accent, Inter and JetBrains Mono, dark mode kept.
- No drag and drop between stages.
- Actions sit in the page header's top right, with the primary action rightmost (the owner chose this over Odoo's top-left placement, so the Heroku look and the layout come from the same world).
- Open decision 22 changes from "polling only" to "events for changes, polling for log text". It is recorded when this is approved.

## Left to the builders

- Exact component structure, the toast library (shadcn's Sonner is the obvious one), and how the debounced refresh is shared.
- Event names beyond the shapes above, as long as `docs/api/events.md` lists them.
- Icons and copy within the mockups' tone.
- Where `currentStep` is computed (the API reading the run's log tail is enough).
