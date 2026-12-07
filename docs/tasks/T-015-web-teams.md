---
id: T-015
title: Teams, members and invites pages
area: web
status: done
depends_on: [T-008, T-014]
---

# T-015: Teams, members and invites pages

## Goal

People create and switch teams, invite others with a link, and manage members' roles from the dashboard.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-008's endpoints and role table
- [open.md](../decisions/open.md): decisions 5 (roles) and 16 (joining a team)

## Deliverables

- **Team pages live under `/teams/[teamId]/…`.** `/` goes to the user's first team, or to "Create your first team" when they have none.
- **A team switcher** at the top of the sidebar lists the user's teams and offers "Create team". The sidebar's Servers entry becomes a link within the current team, and Settings opens the team's settings. Projects stays a placeholder until M2.
- **Members page:** lists members with their roles; change role, remove and leave, offered according to the role table. The API stays the authority, and its errors are shown.
- **Invites:** choose a role, then see the link once with a copy button and its expiry. Pending invites are listed with "Revoke".
- **`/invite/[token]`:** shows the team and role. A logged-in user gets "Join". A logged-out visitor can create an account there or log in, then joins.
- **Team settings:** owners rename or delete the team, deletion after typing its name.

## Acceptance criteria

Playwright tests on a fresh stack prove each of these, and lint, unit tests and the build pass:

1. After setup, the owner is asked to create a team and lands on it.
2. The owner creates a developer invite. In a second browser context, a new person opens the link, creates an account and lands in the team as a developer.
3. The developer sees no invite or role controls.
4. The owner changes the developer to admin, and the change shows for both.
5. The only owner trying to leave sees the API's refusal.
6. A team ID the user does not belong to shows a not-found page.

## Out of scope

Servers (T-016).

## Notes

**Done.** Every criterion is proven by a Playwright test, run on a fresh stack with the brief's commands, twice in a row after rebasing on T-029. Lint, the unit tests (20) and the build pass.

1. `e2e/auth.setup.ts`: after setup, `/` asks "Create your first team"; creating "Ops" lands on its page, with the switcher showing it.
2. `e2e/teams.spec.ts`: the owner creates a developer invite; in a second browser a new person opens the link, creates an account and lands on the team's page as a developer.
3. The developer's members page has no role selects, no Remove, Revoke or invite controls, and no Invites section; only "Leave team".
4. The owner makes the developer an admin. After a reload both see it, and the new admin now sees "Create invite link".
5. The only owner pressing "Leave team" sees the API's "A team needs at least one owner" and stays.
6. The developer opening a team the owner just created gets "Team not found".

Also tested: "Create team" from the switcher; someone who already has an account opens an invite, logs in from it, comes back and joins; an owner renames a team and deletes it after typing its name. Unit tests cover what each role may do on a member row, joining with and without an account, and the team nav.

**Choices made here:**

- **The current team comes from the URL** (`/teams/[teamId]/…`). The sidebar's `TeamNav` reads it with `useParams()`, so the shell needs no team prop. Each team page calls `getTeam(teamId)`, which shows `not-found.tsx` for a team the user is not in; the same page appears for teams that do not exist. `getCurrentUser()` is now wrapped in React's `cache()`, so the menu, the nav and the page share one `/auth/me` call per request.
- **Sidebar:** Servers links to `/teams/<id>/servers`, which T-016 creates (until then it is a 404). I added a Members entry, since the members page needs a way in. Projects stays a disabled placeholder.
- **Role controls** follow `lib/roles.ts`, a copy of T-008's role table. A member's own row offers only "Leave team"; owners can grant any role, admins only admin and developer, and nobody else sees controls. Role changes apply as soon as the select changes; Remove, Leave and Revoke ask for no confirmation. Only team deletion asks you to type the name, as the task says.
- **Invite links** are built from the browser's own address (`window.location.origin`), so they match whatever address the owner uses. Copying falls back to selecting the link where the clipboard is unavailable (plain HTTP on a host other than localhost).
- **`useApiCall()`** wraps client-side changes in a React transition, so a button stays disabled through the call and the `router.refresh()` or navigation after it, and shows the API's message on failure.
- **Two bugs found and fixed here:**
  - **Stale ids:** Next.js keeps pages you navigated away from in the DOM, hidden. Fixed `id`s (`team-name`) then existed twice, and the settings page's label pointed at the hidden `/teams/new` input. All form ids now come from `useId()`.
  - **Playwright context:** in a test, `browser.newContext()` inherits the project's `storageState`, so a "second browser" was logged in as the owner. Second contexts now pass an empty state.
- **Specs** locate with `getByRole`, which skips those hidden pages, and wait for the new page after a client-side navigation. The `expect` timeout is 15 s, because `next dev` compiled one route variant in 4.3 s on first use, more than the 5 s default.

**Outside the web area:** nothing.

**Contract gap, for the api area:** `openapi.json` does not declare `teamId` as a path parameter on any route under `/teams/{teamId}` (25 operations after T-020; the API reads it in its team guard). The generated types therefore reject it, while openapi-fetch still fills it into the URL. `inTeam(teamId, options)` in `lib/api/client.ts` adds it with one cast and keeps bodies and responses typed. Proposed fix: declare the parameter (for example `@ApiParam({ name: 'teamId', format: 'uuid' })` on the team-scoped controllers), then delete `inTeam` and pass `params: { path: { teamId } }`.

**For T-016:** add `src/app/(app)/teams/[teamId]/servers/` (the sidebar already links there), start pages with `getTeam()`, check roles with `lib/roles.ts` (servers: owner and admin manage, developers view), use `useApiCall()` and `inTeam()`, and follow the spec rules in the brief. `firstTeam` ("Ops") from `e2e/test-user.ts` is the team specs work in.
