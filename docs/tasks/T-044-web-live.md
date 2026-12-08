---
id: T-044
title: Live layer, toasts and activity feed
area: web
status: done
depends_on: [T-040, T-043, T-048]
---

# T-044: Live layer, toasts and activity feed

## Goal

The dashboard updates in place as events arrive, shows Live or Reconnecting in the header, toasts finished jobs and alerts, and offers an activity feed component.

## Context

- The plan, **Task 5**: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md). It holds this task's files, interfaces, tests and steps; read its Global Constraints and Review Focus too.
- The design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md); mockups: https://claude.ai/artifact/8e4NXxoTAYEitGFSdPRQGT (the text wins where they differ).
- Your area's brief.

## Deliverables

As the plan's Task 5 lists them.

## Acceptance criteria

1. The five unit tests and the three e2e tests in the plan's Task 5 pass.
2. No `AutoRefresh` and no bell polling remain. The `Pager` exists with its three unit tests, and the Servers list and team Members use it with server-side search (T-048).
3. Lint, unit tests and the build pass; the full e2e suite passes on a fresh stack (run only when the owner says the machine is free).

## Out of scope

Anything another M7 task owns (see the plan's File Structure).

## Notes

**Done,** in lean mode (plan, "Order and parallelism"): lint, the unit tests (99, 36 files) and the build pass, and the browser specs that need no deploy pass on a fresh stack: `live`, `servers` and `teams`, 8 tests with `setup`, in 5.2 minutes. The deploy chain (`projects`, `monitoring`, whose locators this task touched, and the rest) runs with T-045 and T-046's combined run and T-047's full suite, as the owner decided.

1. **The plan's tests:**
   - Pager (`kit/pager.test.tsx`): `Pager shows "26–50 of 132" on page 2 and links to pages 1 and 3`, `Pager disables both arrows when everything fits on one page`, `changing the search resets the page to 1`.
   - Live layer, with a fake `EventSource` (`live/live-provider.test.tsx`, `live/toasts.test.tsx`): `refreshes at most once a second for a burst of events`, `closes the stream when the tab is hidden and refreshes once when it is shown again`, `shows Reconnecting on error and Live on open`, `toasts a failed build with a link, but not a queued one`, `keeps at most three toasts`.
   - Browser (`e2e/live.spec.ts`): `the bell shows a failed bootstrap without a reload`, `typing in an open dialog survives an incoming event`, `blocking the events route shows Reconnecting, unblocking returns to Live`.
2. **No polling left for pages or the bell:** `AutoRefresh` and its three uses are gone, and the bell loads on a `changed` `notification` frame and after a reconnect (`notification-bell.test.tsx`: `loads again when the stream says a notification was raised, and never polls`). The one interval left is the metrics chart asking for readings every minute (T-039), which is data, not page polling.
   - **Servers and Members** use the pager with search on the server (T-048): each page reads `?page=` and `?q=` (and `?status=` for servers), asks the API for one page, and takes the total from `X-Total-Count`. `servers.spec.ts` proves it in the browser: the search goes to `?q=web` and the pager reads "1–1 of 1"; `team-members.test.tsx` covers the Members search through the URL.
3. Lint, unit tests and the build: `dc run --rm dev pnpm --filter @zill/web lint|test|build`, and `tsc` over `src/` and `e2e/`.

**Built,** all in `apps/web/`:

- `src/components/live/`:
  - `use-live-events.ts`: the `LiveEvent` type, `useLiveStatus()`, `useLiveEvents(handler)`, and the small store they read.
  - `live-provider.tsx`: `LiveProvider({ teamId, children? })`, and `TeamLiveProvider`, which reads the team from the URL.
  - `live-indicator.tsx`: the header's Live / Reconnecting.
  - `toasts.tsx`: `LiveToasts`, Sonner's `Toaster` plus the toast rules.
  - `activity-feed.tsx`: `ActivityFeed`.
- `src/components/kit/pager.tsx`: `Pager`, `usePage()`, `useListParam()`; `src/lib/paging.ts`: `PAGE_SIZE`, `pageOf()`, `totalOf()` for server pages. `ListToolbar` takes `pager`.
- `(app)/layout.tsx` mounts the provider, the indicator in the header's `live` slot, and the toasts.
- `src/lib/api/schema.d.ts` regenerated for T-048.

**For T-045, T-046 and T-047:**

- **Server-rendered pages need nothing.** The provider refreshes the current page (`router.refresh()`) on every `activity` and `changed` frame, at most once a second, and once after every reconnect. Client state survives: typed text, open dialogs, menus, a running shell. A component that copies a prop into `useState` once (as `ServerView` does with `initialServer`) does not see the refresh: render from props, or listen.
- **Components that load their own data** subscribe:

  ```tsx
  useLiveEvents((event) => {
    if (event.type === "reset") reload();                           // a reconnect, or more than 500 missed rows
    if (event.type === "changed" && event.kind === "build" && event.id === buildId) reload();
    if (event.type === "activity" && event.activity.instanceId === instanceId) reload();
  });
  ```

  `LiveEvent` is `{ type: "activity", activity: ActivityDto } | { type: "changed", kind, id, projectId? } | { type: "reset" }`. Handle `reset`: `changed` frames are never replayed. The handler always sees the latest props (it is an Effect Event); it works anywhere under `(app)/layout.tsx`.
- **`useLiveStatus()`** returns `"live" | "reconnecting" | null` (null: no stream, outside a team or before it first answers). Only the header needs it.
- **`ActivityFeed({ teamId, projectId?, instanceId?, limit = 10 })`** renders its own card (a region named "Activity", heading included), for a page's aside: the latest `limit` rows, refetched when activity arrives (one request per burst), and "View all", linking to `/teams/:t/activity?instanceId=…` or `?projectId=…` (or no filter). Pass `instanceId` for an instance's Overview (T-046), `projectId` for a project (T-045). T-047: the team Activity page reads those two query values.
- **Toasts** need nothing: every `build`, `backup` and `restore` outcome and the two alert kinds toast, with "View" linking to the activity's `link`.
- **`Pager({ total, pageSize = 25 })`**, usually through `ListToolbar`'s `pager={{ total }}`. It reads the URL, so it renders under a Suspense boundary (every page's async part already is). The server page reads `searchParams`, takes `{ offset, limit } = pageOf(page)` from `@/lib/paging` and the total from `totalOf(response)`; the servers and members pages show the pattern. In a client component that fetches itself, `usePage()` gives `{ page, offset, limit }`.
- **Search and filters on a paginated list:** `const [query, setQuery] = useListParam("q", 300)` keeps the value in `?q=` (300 ms after typing pauses) and drops `?page=`; a filter is `useListParam("status")` (no delay). Pass `{ placeholder, value: query, onChange: setQuery }` to `ListToolbar`'s `search`. Trim `q` on the server before sending it.
- **The API refuses unknown query parameters (400):** never forward the dashboard's `?page=`; pass `limit` and `offset`. A list called without `limit` returns 25: pass `limit: 100` where a page needs every row (the servers select on New project, which T-045 adapts).

**Choices made here:**

- **The provider is mounted in `(app)/layout.tsx`**, behind its own Suspense boundary, reading the team from the URL, and shares its state through a small external store, so the header's indicator and the bell, which sit above the team pages, can read it (T-043's note).
- **Reconnects:** a dropped stream reconnects by itself with `Last-Event-ID`. A refused one (404, 429, 503) stays closed by the browser, so a new stream opens after a pause that doubles up to 30 seconds and resumes with `?after=` from the last id seen.
- **Refreshes:** the first of a burst at once, the rest together a second later, so a page reacts at once and a burst costs at most two refreshes a second apart.
- **Toasts** go through Sonner (mounted here, as T-043 planned), at most three on screen (`visibleToasts`), in a region named "Updates".
- **Pending invites** stay one list of the latest 100, without a pager: few, and short-lived. T-047 makes them a secondary list (owner's call).
- **The bootstrap waits in e2e are 10 minutes** (tests 15): a bootstrap is mostly downloads, which slow down when another test server on this machine downloads at the same time. The specs prove it reaches Ready, not how fast.

**Outside the web area:** nothing.
