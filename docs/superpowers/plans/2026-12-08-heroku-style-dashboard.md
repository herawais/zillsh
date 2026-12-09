# Heroku-style dashboard with live updates: implementation plan (M7)

> **For agentic workers:** This repo runs each task as an area agent in its own worktree (AGENTS.md, Working rules); the owner reviews and merges. Each task below has a task file in `docs/tasks/` (T-040 to T-047) that points here; the task file holds status and Notes, this plan holds the decisions. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Rebuild the dashboard in a simple, clean Heroku style on one fixed layout system, and make it live: what happens on a server shows in the open page without a reload.

**Architecture:**
- **API:** a new Activity log records each event worth showing a person and publishes it, with lighter "changed" signals, to a Redis channel per team. A server-sent event stream per team relays the channel to the dashboard, and replays missed activity on reconnect.
- **Dashboard:** keeps its data fetching, refreshes on events, and composes every page from one kit of templates. Lint and a browser check enforce the kit.

**Tech Stack:** NestJS 12, TypeORM 1.1, ioredis (installed with BullMQ), Next.js 16 App Router, shadcn/ui on Base UI, Sonner, Playwright 1.65.2, Vitest.

**Spec:** [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../specs/2026-12-08-heroku-style-dashboard-design.md). Mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT. Where a mockup and the spec differ, the spec wins.

## Global Constraints

- **Docker Compose only;** every command in this plan runs through `dc` (AGENTS.md).
- **Actions** sit at the top right of the page header, primary rightmost, then a "⋯" menu. Delete and remove only as the last, red item of a "⋯" menu, in a danger zone, or in a confirm dialog.
- **Search** is the first control of the list toolbar, on the left; "/" focuses it.
- **Pagination:**
  - The pager sits at the right end of the list toolbar ("1–25 of 132 ‹ ›"), always shown on a paginated list.
  - 25 per page, the page in the URL as `?page=`, search and filters on the server.
  - The API takes `?limit=` (default 25, max 100), `&offset=` and `&q=`, and returns the total in an `X-Total-Count` header, with response bodies unchanged.
- **Form footer:** "Unsaved changes" on the left, then Cancel, then Save on the right. Save is enabled only when dirty, and `⌘S`/`Ctrl+S` saves.
- **Record tabs:** each is its own URL, a link with `aria-current="page"`. The first is the overview (Overview; Pipeline for a project), the last is Settings.
- **Accent:** indigo `#4338CA` as `--primary`. Fonts: Inter (text) and JetBrains Mono (commits and code) through `next/font`.
- **Status pills** always show text: green Running/Succeeded/Ready, amber Building/Bootstrapping/Queued, red Failed/Unreachable, grey otherwise.
- **Events carry ids, kinds, statuses and the short message only:** never a secret, a key or log text.
- **Activity is kept 90 days.** A replay sends at most 500 rows; beyond that it sends `reset`.
- **Stream caps:** 10 open streams per user and 1,000 in all, else 429. A stream re-checks membership every 60 s and sends a heartbeat comment every 15 s.
- **The live connection is open only while its tab is visible.** Router refreshes are debounced to at most one a second.
- **Toasts** for `build.succeeded`, `build.failed`, `backup.succeeded`, `backup.failed`, `restore.succeeded`, `restore.failed`, `alert.raised` and `server.unreachable` only, at most 3 on screen.
- **Instance memory limit:** 2 GB (2147483648 bytes, `MemoryMax` from open decision 19). Python 3.10 for Odoo 16.0 and 17.0, 3.12 for 18.0 and 19.0.
- **Web end-to-end suites run one at a time** on this machine: the Docker VM holds one web stack's browser tests (M6 lesson). Agents ask the owner before starting one.

## Review Focus

1. **A dropped connection mid-build** (laptop sleeps, proxy timeout). Expected: the page shows Reconnecting, then catches up with exactly the missed activity, and its card shows the final state. Test owner: T-040 (replay) and T-044 (refresh on reopen).
2. **Typing in a form while events arrive.** Expected: the text, the open dialog and the focus stay. Test owner: T-044 (an event during an open dialog).
3. **A member removed while their tab is open.** Expected: their stream closes within seconds and the page stops updating. Test owner: T-040.
4. **Two teams on one Zillsh.** Expected: neither stream ever carries the other's events, including replay. Test owner: T-040.
5. **A long build log while a build card is open.** Expected: `currentStep` changes at most every 3 s, with no event storm. Test owner: T-041 (throttle).

---

## File Structure

| Path | Task | Responsibility |
|---|---|---|
| `apps/api/src/modules/activity/activity.entity.ts` | T-040 | `Activity` entity, table `activities` |
| `apps/api/src/modules/activity/kinds.ts` | T-040 | `ACTIVITY_KINDS`, `TOAST_KINDS`, types |
| `apps/api/src/modules/activity/live-events.ts` | T-040 | Redis pub/sub per team |
| `apps/api/src/modules/activity/activity.service.ts` | T-040 | `record`, `changed`, `list`, `replay`, `prune` |
| `apps/api/src/modules/activity/activity.controller.ts` | T-040 | `GET activity`, `GET events` (SSE) |
| `apps/api/src/modules/activity/activity.module.ts` | T-040 | exports `ActivityService` |
| `apps/api/src/migrations/<ts>-Activity.ts` | T-040 | the table and its indexes |
| `docs/api/events.md` | T-040 | the stream contract (api writes, web reads) |
| `apps/api/src/modules/projects/current-step.ts` | T-042 | `currentStepOf(log)` |
| `apps/api/src/engine/processors/step-signal.ts` | T-041 | throttled "build step changed" signal |
| `apps/web/src/components/kit/*` | T-043 | atoms, molecules, organisms, templates |
| `apps/web/src/components/app-header.tsx` | T-043 | the top header, replacing the sidebar shell |
| `apps/web/src/components/live/*` | T-044 | `LiveProvider`, `useLiveEvents`, `LiveIndicator`, `ActivityFeed`, toasts |
| `apps/web/src/app/(app)/teams/[teamId]/projects/[projectId]/(record)/*` | T-045 | project record routes |
| `apps/web/src/app/(app)/teams/[teamId]/projects/[projectId]/instances/[instanceId]/*` | T-046 | instance record routes |
| `apps/web/src/app/(app)/teams/[teamId]/activity/page.tsx` | T-047 | team activity |
| `apps/web/eslint.config.mjs`, `apps/web/e2e/layout.spec.ts` | T-047 | enforcement |

## Order and parallelism

**Lean mode (owner, 2026-12-08), for the rest of M7:**
- T-048 and T-044 to T-047 skip the deploy specs, since they don't touch the engine.
- One web agent takes T-044, T-045, T-046 and T-047 in sequence, with targeted browser specs per task, and the owner merges each.
- The full browser suite runs once, at the end of T-047.
- Scope is frozen: new UI requests are listed for after M7.


T-040, T-042 and T-043 start together. T-048 (pagination in the API) starts as soon as it's planned; T-044 builds the `Pager` and needs T-048 for the Servers and Members lists. T-041 needs T-040. T-044 needs T-040 and T-043. T-045 and T-046 need T-042, T-043 and T-044, and run in parallel, with their e2e runs one at a time. T-047 needs T-045 and T-046.

---

### Task 1 (T-040, api): Activity log and live event stream

**Files:**
- Create: the `apps/api/src/modules/activity/` files above, the migration, `docs/api/events.md`, `apps/api/test/activity.e2e-spec.ts`
- Modify:
  - `src/config/database.ts` (entity and migration lists)
  - `src/app.module.ts`
  - `projects.service.ts`, `backups.service.ts`, `servers.service.ts`, `teams.service.ts`, `monitoring/alerts.service.ts` (their `record` and `changed` calls, below)

**Interfaces:**
- Produces:
  - **Entity:**
    - `Activity { id: string /* bigint identity */; teamId: string; kind: ActivityKind; projectId: string | null; branch: string | null; instanceId: string | null; relatedInstanceId: string | null; serverId: string | null; actorId: string | null; message: string /* ≤500 */; link: string | null; createdAt: Date }`
    - Foreign keys: team (cascade); project, server and actor (set null). Instance ids carry no foreign key, so history outlives the instance.
    - Indexes: `(team_id, id)`, `(instance_id, id)`, `(related_instance_id, id)`, `(project_id, id)`, `(server_id, id)`.
  - **`ActivityKind`:** `'build.queued' | 'build.started' | 'build.succeeded' | 'build.failed' | 'instance.removal_queued' | 'instance.removed' | 'instance.removal_failed' | 'stage.changed' | 'backup.queued' | 'backup.succeeded' | 'backup.failed' | 'restore.queued' | 'restore.succeeded' | 'restore.failed' | 'server.bootstrap_queued' | 'server.bootstrap_succeeded' | 'server.bootstrap_failed' | 'server.unreachable' | 'server.recovered' | 'alert.raised' | 'alert.resolved' | 'member.joined' | 'member.removed'`
  - **`ActivityDto`:** `{ id: string; kind: ActivityKind; message: string; link: string | null; projectId: string | null; branch: string | null; instanceId: string | null; relatedInstanceId: string | null; serverId: string | null; actor: { id: string; name: string } | null; createdAt: Date }`
  - **`ActivityService`:**
    - `record(input: { teamId; kind; message; link?; projectId?; branch?; instanceId?; relatedInstanceId?; serverId?; actorId? }): Promise<ActivityDto>`: inserts, then publishes `{ type: 'activity', activity }`
    - `changed(teamId: string, change: { kind: 'instance' | 'build' | 'server' | 'backup' | 'notification' | 'member'; id: string; projectId?: string }): Promise<void>`
    - `list(teamId, { projectId?, instanceId?, before?: string, limit?: number /* default 50, max 100 */ }): Promise<ActivityDto[]>`
    - `replay(teamId, afterId: string): Promise<ActivityDto[] | 'reset'>`
    - `prune(days = 90): Promise<number>`
  - **`LiveEvents`:** `publish(teamId: string, event: LiveEvent): Promise<void>` and `subscribe(teamId: string, onEvent: (e: LiveEvent) => void): Promise<() => Promise<void>>`. Channel `zill:team:<teamId>`. Each subscription is its own ioredis connection from `loadEngineConfig().redis`.
  - **Endpoints:**
    - `GET /teams/:teamId/activity?projectId&instanceId&before&limit`
    - `GET /teams/:teamId/events`, with the `Last-Event-ID` header or `?after=`
  - `ActivityModule` exports `ActivityService`.
- **Feed rules (spec):**
  - instance feed: `instance_id = X OR related_instance_id = X OR (server_id = X's server AND instance_id IS NULL AND project_id IS NULL)`
  - project feed: `project_id = P OR (server_id = P's server AND instance_id IS NULL AND project_id IS NULL)`
- **Where the API records** (the actor is the request's user):
  - build queued: manual and push; actor null for a push
  - removal queued, stage changed
  - backup queued (manual; null actor for scheduled ones), restore queued
  - bootstrap queued
  - member joined (invite accepted), member removed, which also sends `changed {kind:'member', id:userId}`
  - `AlertsService`: server unreachable or recovered → `server.unreachable` / `server.recovered`; disk or memory raised or resolved → `alert.raised` / `alert.resolved`; every notification → `changed {kind:'notification'}`
  - `runFailed` records nothing: the engine records `*.failed`

- [ ] **Step 1: Write the failing e2e tests** in `test/activity.e2e-spec.ts`:
  - `records activity on queueing a build and lists it newest first`
  - `the instance feed includes rows naming it as related, and its server's alerts, but not another instance's`
  - `a stream never carries another team's events`: two teams, each listening, and a record in team A arrives only on A
  - `reconnecting with Last-Event-ID replays exactly the missed rows, in order`
  - `more than 500 missed rows send reset`
  - `a removed member's stream closes within 5 s`: lower the recheck with `ACTIVITY_RECHECK_MS` (test env 1000) and rely on the immediate `changed` member signal
  - `the 11th stream of one user gets 429`
  - `events carry no log text`: a record whose run log holds "SECRET-LOG" never shows it on the stream
- [ ] **Step 2: Run them and see them fail:** `dc run --rm dev sh -c 'cd apps/api && pnpm exec vitest run test/activity.e2e-spec.ts'` fails with a 404 on `/activity`.
- [ ] **Step 3: Implement** the entity, migration, kinds, `LiveEvents`, `ActivityService` and controller.
  - The stream is written to the raw Express response like T-035's shell output: headers `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.
  - Frames: `id:` plus `event: activity`, or `event: changed` with no id, or `event: reset`, and `: ping` every 15 s.
  - Order: subscribe first, then replay, buffering live events until the replay is sent, so nothing falls between the two.
  - Recheck membership every `ACTIVITY_RECHECK_MS` (default 60000).
- [ ] **Step 4: Add the `record` and `changed` calls** in the services listed.
- [ ] **Step 5: Write `docs/api/events.md`** (frames, kinds, replay, reset, caps, an EventSource example) and regenerate OpenAPI: `dc run --rm dev pnpm --filter @zill/api openapi`.
- [ ] **Step 6: Run** the tests, lint and the whole suite (`dc up -d --wait testserver s3` first). Expect everything to pass.
- [ ] **Step 7: Commit.** Notes, then `status: done`.

### Task 2 (T-041, engine): Activity at engine transitions

**Files:**
- Modify: `src/engine/processors/instance-jobs.ts`, `backup-jobs.ts`, `server-bootstrap.ts`, `engine.processor.ts` (prune), `engine-workers.module.ts` (import `ActivityModule`), `playbook-runs.ts` (step signal)
- Create: `src/engine/processors/step-signal.ts` and `step-signal.spec.ts`

**Interfaces:**
- Consumes: `ActivityService.record`, `.changed` and `.prune` (T-040).
- Records:
  - `build.started` on claim
  - `build.succeeded`, with `relatedInstanceId` = the production instance when the result's `database` is `copied`
  - `build.failed`
  - `instance.removed`, `instance.removal_failed`
  - `backup.succeeded`, `backup.failed`, `restore.succeeded`, `restore.failed`
  - `server.bootstrap_succeeded`, `server.bootstrap_failed`
  - the actor of each is the run's `created_by`
- Signals `changed {kind:'instance'}` on each instance status change, `changed {kind:'server'}` on bootstrap status, and `changed {kind:'backup'}` on backup status.
- Produces: `class StepSignal { constructor(emit: () => void, minIntervalMs = 3000); line(text: string): void }`. It calls `emit` when a line starts with `TASK [` and at least `minIntervalMs` have passed since the last emit, and once more for the last such line seen (trailing). It's wired so each emit sends `changed {kind:'build', id: buildId, projectId}`.

- [ ] **Step 1: Failing unit test** `step-signal.spec.ts`:
  - `emits on the first TASK line`
  - `emits at most once per 3 s however many TASK lines arrive` (fake timers)
  - `emits once more for the last TASK line after the interval`
  - `ignores other lines`
- [ ] **Step 2: Run and see it fail:** `dc run --rm dev sh -c 'cd apps/api && pnpm exec vitest run src/engine/processors/step-signal.spec.ts'`.
- [ ] **Step 3: Implement** `StepSignal` and wire it into `PlaybookRuns.execute` through an optional `onStep` option.
- [ ] **Step 4: Extend `instance-jobs.spec.ts`:** after the first deploy, the team's activity holds `build.queued`, `build.started` and `build.succeeded` for that build, in that order. The unknown-key deploy has `build.failed`. Removal has `instance.removed`.
- [ ] **Step 5: Extend `backup-jobs.spec.ts`:** `backup.succeeded` and `restore.succeeded` recorded. The daily prune job deletes activity older than 90 days and keeps newer.
- [ ] **Step 6: Run the engine specs** against the test server, then the whole suite. Commit, Notes, done.

### Task 3 (T-042, api): Data for the new pages

**Files:**
- Modify: `src/modules/projects/dto.ts`, `projects.service.ts`, `projects.controller.ts`
- Create: `current-step.ts`, `current-step.spec.ts`, `instances.controller.ts` (or a route in the projects controller)
- Test: `test/projects.e2e-spec.ts`

**Interfaces:**
- Produces:
  - `currentStepOf(log: string): string | null`: the last line matching `/^TASK \[(?:[\w-]+ : )?(.+?)\]/m` → group 1, read from the last 64 KB of the log
  - **`BuildDto`** gains `currentStep: string | null`, set only while the run is `running`
  - **`InstanceDto`** gains `memoryUsed: number | null` (bytes, the latest reading in the last 5 minutes), `memoryLimit: number` (2147483648) and `lastBackupAt: Date | null` (the latest successful backup)
  - **`GET /teams/:teamId/instances/:instanceId`** → `InstanceDetailDto`, everyone in the team:
    - `{ id; hostname; url; status; stage; branch; projectId; projectName; serverId; serverName; odooVersion; pythonVersion: '3.10' | '3.12'; database: string /* zill_<id> */; memoryUsed; memoryLimit; lastBackupAt; currentBuild: BuildDto | null }`
    - 404 outside the team
  - **`PATCH /teams/:teamId/projects/:projectId`** `{ name?: string; gitUrl?: string }`, owners and admins:
    - same validation as creation, 409 for a duplicate name
    - the slug, and so every host name, never changes
    - records nothing (no activity kind for it)

- [ ] **Step 1: Failing tests:**
  - `current-step.spec.ts`: `returns the last task name without its role`, `returns null without a TASK line`, `reads only the log's tail`
  - e2e:
    - `a running build reports its current step`
    - `the project's branches carry memory, its limit and the last backup`
    - `the instance endpoint returns its header data, 404 for another team`
    - `PATCH renames a project and changes its repository, keeps its slug, refuses developers`
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Regenerate OpenAPI.
- [ ] **Step 4: Run** lint and the whole suite. Commit, Notes, done.

### Task 4 (T-043, web): Layout kit, header and the simple pages

**Files:**
- Create:
  - `src/components/kit/`: `page-header.tsx`, `actions-menu.tsx`, `list-toolbar.tsx`, `data-list.tsx`, `record-tabs.tsx`, `form-section.tsx`, `form-footer.tsx`, `danger-zone.tsx`, `confirm-dialog.tsx`, `status-pill.tsx`, `stage-pill.tsx`, `list-page.tsx`, `record-page.tsx`, plus a unit test per molecule and organism
  - `src/components/app-header.tsx`, `team-switcher.tsx`
- Modify:
  - `src/app/layout.tsx` (fonts) and `src/app/globals.css` (tokens)
  - `src/app/(app)/layout.tsx`, which uses `AppHeader` instead of the sidebar shell
  - the servers pages
  - team Settings as a record: `settings/(general|members|backup-storage|notifications)`, replacing the `members` and `settings` pages and redirecting the old URLs
  - the auth pages (typography only)
  - the affected e2e specs (locators only; every criterion kept)

**Interfaces (Produces, used by T-044 to T-047):**
- `PageHeader({ breadcrumb: { label: string; href?: string }[]; title: string; pills?: ReactNode; meta?: ReactNode; actions?: { primary?: Action; secondary?: Action[]; menu?: MenuItem[] } })`
  - renders `data-page-header`; the primary button carries `data-primary-action`
  - `Action = { label: string; onClick?: () => void; href?: string; disabled?: boolean }`
- `ActionsMenu({ label: string; items: MenuItem[] })`
  - `MenuItem = Action & { destructive?: boolean }`
  - destructive items render last, after a separator, red, with `data-destructive`
- `ListToolbar({ search: { placeholder: string; value: string; onChange(v: string): void }; filters?: ReactNode; count?: string })`
  - "/" anywhere outside an input focuses the search
- `DataList<T>({ columns: { header: string; cell(row: T): ReactNode; align?: 'end' }[]; rows: T[]; rowHref?(row: T): string; rowMenu?(row: T): MenuItem[]; empty: ReactNode; state?: 'loading' | 'error' })`
- `RecordTabs({ tabs: { label: string; href: string }[] })`: links, `aria-current="page"` on the match
- `FormSection({ title: string; description?: string; children })`
- `FormFooter({ dirty: boolean; saving: boolean; onCancel(): void })`: submit button "Save"; `⌘S`/`Ctrl+S` submits the enclosing form
- `DangerZone({ items: { title: string; description: string; action: ReactNode }[] })`: renders `data-danger-zone`
- `ConfirmDialog({ title; description; confirmLabel; destructive?: boolean; typeToConfirm?: string; onConfirm(): Promise<void> | void; trigger: ReactNode })`: an alert dialog; confirm disabled until `typeToConfirm` is typed
- `StatusPill({ status: string })` and `StagePill({ stage })`
- `ListPage({ header; toolbar?; children })` and `RecordPage({ header; tabs; children })`
- `AppHeader` exposes a `live` slot that T-044 fills

- [ ] **Step 1: Failing unit tests:**
  - `ActionsMenu puts destructive items last, after a separator`
  - `FormFooter disables Save until dirty and saves on Ctrl+S`
  - `ListToolbar focuses search on "/" but not while typing in an input`
  - `ConfirmDialog enables confirm only after the typed name matches`
  - `RecordTabs marks the current tab with aria-current`
- [ ] **Step 2: Run and see them fail:** `dc run --rm dev pnpm --filter @zill/web test`.
- [ ] **Step 3: Implement** the kit on shadcn/Base UI primitives (add Sonner now for T-044), the tokens with a dark-mode pair for each (next-themes stays), the fonts and the header.
- [ ] **Step 4: Rebuild** the Servers list and server pages, team Settings with its tabs, and the auth pages on the kit.
- [ ] **Step 5: Run** lint, unit tests and the build. Then, when the owner says the machine is free, the full e2e suite on a fresh stack. Commit, Notes, done.

### Task 5 (T-044, web): Live layer, toasts and activity feed

**Files:**
- Create: `src/components/live/live-provider.tsx`, `use-live-events.ts`, `live-indicator.tsx`, `activity-feed.tsx`, `toasts.tsx`, plus tests
- Modify:
  - `src/app/(app)/teams/[teamId]/layout.tsx` (wrap in `LiveProvider`)
  - `notification-bell.tsx` (no polling)
  - remove `auto-refresh.tsx` and its uses
- e2e: `e2e/live.spec.ts`

**Interfaces:**
- Consumes: `docs/api/events.md` (T-040) and `AppHeader`'s `live` slot (T-043).
- Produces:
  - `LiveProvider({ teamId: string; children })`
  - `useLiveStatus(): 'live' | 'reconnecting'`
  - `useLiveEvents(handler: (e: LiveEvent) => void): void`
  - `LiveEvent = { type: 'activity'; activity: ActivityDto } | { type: 'changed'; kind: string; id: string; projectId?: string } | { type: 'reset' }`
  - `ActivityFeed({ teamId: string; projectId?: string; instanceId?: string; limit?: number })`: fetches `GET activity` and refetches on an `activity` event. In a page's aside it shows the latest `limit` (10) with "View all", which opens the team's Activity filtered to it.
  - **`Pager({ total: number; pageSize?: number /* 25 */ })`** in `src/components/kit/pager.tsx` (owner's addition):
    - shows "1–25 of 132" and ‹ ›, reading and writing `?page=` through the router
    - disables the arrows at the ends and on a single page
    - `ListToolbar` takes `pager?: { total: number; pageSize?: number }` and renders it in the count's place
    - `usePage(): { page: number; offset: number; limit: number }` gives pages their query values
  - T-044 also moves the Servers list and team Members onto the pager and server-side search (T-048's API).
- **Behavior:**
  - an `EventSource` only while `document.visibilityState === 'visible'`, closed when hidden and reopened on show
  - `router.refresh()` debounced at 1000 ms on any `activity` or `changed` event
  - one refresh on every reopen and on `reset`
  - toasts for the global `TOAST_KINDS`, linking to the activity's `link`, at most 3

- [ ] **Step 0: Failing unit tests for the pager:**
  - `Pager shows "26–50 of 132" on page 2 and links to pages 1 and 3`
  - `Pager disables both arrows when everything fits on one page`
  - `changing the search resets the page to 1`
- [ ] **Step 1: Failing unit tests** with a fake `EventSource`:
  - `refreshes at most once a second for a burst of events`
  - `closes the stream when the tab is hidden and refreshes once when it is shown again`
  - `shows Reconnecting on error and Live on open`
  - `toasts a failed build with a link, but not a queued one`
  - `keeps at most three toasts`
- [ ] **Step 2: Failing e2e** `live.spec.ts`:
  - `the bell shows a failed bootstrap without a reload`
  - `typing in an open dialog survives an incoming event`
  - `blocking the events route shows Reconnecting, unblocking returns to Live`, with `page.route('**/events*', r => r.abort())`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** lint, unit tests and the build, then the e2e suite when the machine is free. Commit, Notes, done.

### Task 9 (T-048, api): Pagination and server-side search on list endpoints

**Files:**
- Create: `src/common/pagination.ts`
- Modify: the list routes in `projects`, `servers`, `backups`, `activity` and `teams` (members, invites)
- Test: `test/pagination.e2e-spec.ts`

**Interfaces:**
- Produces:
  - **`PageQuery`** (class-validator DTO): `{ limit?: number /* 1..100, default 25 */; offset?: number /* ≥ 0, default 0 */; q?: string /* ≤ 100 chars */ }`
  - **`sendPage<T>(res: Response, rows: T[], total: number): T[]`**: sets `X-Total-Count`, exposed in OpenAPI with `@ApiHeader`/`@ApiResponse` headers
- **Endpoints and what `q` searches** (case-insensitive substring, team-scoped as now):
  - `GET /teams/:teamId/projects`: name or repository
  - `GET /teams/:teamId/servers`: name or host
  - `GET /teams/:teamId/projects/:projectId/builds?branch=`: branch, commit or message
  - `GET /teams/:teamId/backups?instanceId=`: source host name
  - `GET /teams/:teamId/activity`: message. `before` keeps working, and `offset` is ignored when `before` is given. `?kind=` takes an exact kind or a group, the part before the dot (added after T-048 by the owner).
  - `GET /teams/:teamId/members`: name or email
  - `GET /teams/:teamId/invites`: role
  - `GET /teams/:teamId/servers/:serverId/runs`: playbook
- Order: newest first, except Projects, Servers and Members, which are by name.
- Bodies stay arrays, so today's clients keep working.

- [ ] **Step 1: Failing e2e:**
  - `each list returns at most limit rows from offset, and X-Total-Count is the full count`
  - `q filters before counting`
  - `limit over 100 or a negative offset is 400`
  - `another team's rows never count`
- [ ] **Step 2: Implement.** Regenerate OpenAPI.
- [ ] **Step 3: Run** lint and the whole suite. Commit, Notes, done.

### Task 6 (T-045, web): Project record: pipeline, builds, backups, activity, settings

**Files:**
- Create: `src/app/(app)/teams/[teamId]/projects/[projectId]/(record)/` with `layout.tsx` (header plus tabs), `page.tsx` (Pipeline), `builds/page.tsx`, `backups/page.tsx`, `activity/page.tsx`, `settings/page.tsx`; `src/components/pipeline-card.tsx`
- Modify:
  - **`projects/page.tsx`, the Projects list** (owner's review): a `ListPage` built exactly like the Servers list
    - breadcrumb "<team> / Projects", the subtitle, "New project" as the primary action
    - a `ListToolbar` (search, a filter, the count)
    - a `DataList` with name, repository, Odoo version, server, branches and created, and a row "⋯"
    - the empty state in the list card
  - `projects/new/page.tsx` on the Form template, its footer reading Cancel, then Create project
  - `new-project.tsx` (kit), and `branch-menu.tsx`, which becomes the card's "⋯" items
  - the project e2e specs (`projects`, `stages`, `backups`, `monitoring`, `devtools` locators)

**Interfaces:**
- Consumes: `BranchDto` with the new `InstanceDto` fields, `BuildDto.currentStep` and `database`, `PATCH project` (T-042); the kit (T-043); `ActivityFeed` and the live provider (T-044).
- **Pipeline:**
  - columns Development, Staging and Production, each with the spec's one-line description
  - each card: the branch name linking to its instance; a status pill; the commit; when it was deployed and how long it took; Open Odoo or View log
  - a building card: an indeterminate bar plus `currentStep`
  - a copied staging card: "Copied from production N min ago"
  - the production card adds memory (`memoryUsed` of `memoryLimit`) and the last backup
  - search filters cards by branch name, and "Status" filters by instance status
- **Header actions:** Deploy a branch (primary), then "⋯": Settings, then Remove project, red, last.
- **Settings tab:**
  - General: name, repository, Odoo version (disabled), server (disabled)
  - Git access: deploy key and webhook URL, each with Copy
  - the form footer
  - a danger zone with Remove project, typed confirmation

- **Pagination:** the Projects list, the Builds tab and the Backups tab use the `Pager` (T-044) with server-side search (T-048).

- [ ] **Step 1: Failing e2e** `pipeline.spec.ts`:
  - `a branch built from another browser context moves from Building to Running on this page without a navigation, with a toast`
  - `a building card shows an indeterminate bar and the current step`
  - `search narrows the cards to matching branches`
  - `renaming the project saves only when changed, and Cancel restores it`
  - `Remove project is only in the "⋯" menu and the danger zone`
- [ ] **Step 2: Implement**, then rewrite the touched specs' locators.
- [ ] **Step 3: Run** lint, unit tests and the build, then the full e2e suite when the machine is free. Commit, Notes, done.

### Task 7 (T-046, web): Instance record: overview and tabs

**Files:**
- Create: `src/app/(app)/teams/[teamId]/projects/[projectId]/instances/[instanceId]/` with `layout.tsx`, `page.tsx` (Overview), and `builds`, `logs`, `mail`, `shell`, `metrics`, `backups`, `settings` (each a `page.tsx`)
- Modify: the existing instance components (`instance-log`, `instance-mail`, `instance-shell`, `metrics`, `instance-backups`), which move into those routes; remove `instance-tabs.tsx`; the devtools, monitoring and backups specs

**Interfaces:**
- Consumes: `GET /instances/:id` (T-042), the kit (T-043), `ActivityFeed` (T-044).
- **Header:**
  - breadcrumb Projects / project / branch
  - title, stage pill, status pill, URL
  - actions: Deploy (secondary), Open Odoo (primary), then "⋯": Back up now, Change stage…, Copy instance URL, then Remove branch…, red, last
- **Tabs:**
  - Overview, Builds, Logs, Mail, Shell, Metrics, Backups, Settings
  - Mail hidden on production; Shell hidden for developers on production
- **Overview:**
  - Current build: status, commit, deployed when and how, duration, database
  - Resources: server, Odoo and Python, database, a memory bar, a CPU line from the T-038 metrics endpoint, last hour
  - Backups summary with Back up now
  - `ActivityFeed` for the instance on the right
- **Shell tab:** the session ends on leaving the tab's route (unmount) and on `pagehide`, as today.
- **Pagination:** the Builds and Backups tabs use the `Pager` (T-044) with server-side search (T-048). The Overview's feed shows the latest 10 with "View all".

- [ ] **Step 1: Failing e2e** `instance.spec.ts`:
  - `Overview shows the current build, resources and the instance's activity`
  - `each tab is its own URL and survives a reload`
  - `leaving the Shell tab ends the session (input then gets 409)`
  - `the "⋯" menu lists Remove branch last, in red`
- [ ] **Step 2: Implement**, then move the existing tab contents and their specs.
- [ ] **Step 3: Run** lint, unit tests and the build, then the full e2e suite when the machine is free. Commit, Notes, done.

### Task 8 (T-047, web): Team activity and layout enforcement

**Files:**
- Create: `src/app/(app)/teams/[teamId]/activity/page.tsx`, `e2e/layout.spec.ts`
- Modify:
  - `apps/web/eslint.config.mjs`, and `apps/web/AGENTS.md` (the positions, as rules)
  - **the last pages not yet on the kit** (owner's review):
    - the teams list at `/teams` as a `ListPage`, linked from the team switcher's "All teams"
    - `/` keeps opening the last-used team, or the first one
    - `teams/new` on the Form template, and the invite page

**Interfaces:**
- Consumes: everything above.
- **The Activity page** is a List page: search by message, filters for project and kind, and the `Pager`. The teams list and a server's runs are paginated too.
- **Lint:** `no-restricted-imports` for files matching `src/app/**/page.tsx` and `src/app/**/layout.tsx`. It refuses `@/components/ui/*`, with the message "Pages compose kit templates and organisms (see apps/web/AGENTS.md, Layout)".

- [ ] **Step 1: Failing e2e** `layout.spec.ts`, which walks every page a seeded owner can reach: teams, projects list, pipeline and its tabs, an instance and its tabs, servers, a server, team settings and its tabs, activity. On each it asserts:
  - exactly one `[data-page-header]`
  - at most one `[data-primary-action]`
  - every `[data-destructive]` lies inside `[role=menu]`, `[data-danger-zone]` or `[role=alertdialog]`
  - when a `[data-list-toolbar]` exists, its first focusable element is the search
  - **alignment** (owner's review: Projects and Servers didn't line up): the page header's left edge and its primary action's right edge equal the app header's content edges within 1 px, at 1280 px and 1920 px wide
  - **an empty list** renders its empty state inside the list's card, never as bare text
  - **a list page** is never missing its `[data-list-toolbar]` (search) once it lists anything
  - **every paginated list** shows its pager (`[data-pager]`) at the right end of the toolbar
  - **which lists:** the toolbar and pager checks apply to each page's `data-list="primary"`. Secondary lists inside a record tab (pending invites) carry `data-list="secondary"`, with a heading and a count instead. Both kinds align to the content edges.
- [ ] **Step 2: Add the lint rule.** Run `dc run --rm dev pnpm --filter @zill/web lint` and fix every page it flags.
- [ ] **Step 3: Implement** the Activity page and write the brief's Layout section.
- [ ] **Step 4: Run** the full e2e suite on a fresh stack (every v1 criterion plus M7's). Commit, Notes, done.
