---
id: T-014
title: Setup, login and logout pages
area: web
status: done
depends_on: [T-007, T-013]
---

# T-014: Setup, login and logout pages

## Goal

The first visitor of a fresh install creates the first account. After that, people log in and out, and nobody sees the dashboard without a session.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-007's endpoints in `docs/api/openapi.json`
- [open.md](../decisions/open.md): decision 15 (first account)

## Deliverables

- **`/setup`:** name, email, password and confirmation. Shown only while setup is needed; otherwise it redirects to `/login`.
- **`/login`:** email and password. Shows the API's error, and a clear message when login is throttled.
- **Every other page** redirects to `/login` without a valid session, and back to the page asked for after logging in.
- **The header** shows the user's name in a menu with "Log out".
- Forms are built from shadcn/ui components, have labels, work with the keyboard, and disable their button while submitting.
- **The Playwright `setup` project** (T-013's convention): it completes `/setup` with the fixed test credentials and saves the logged-in state for every later spec.

## Acceptance criteria

Playwright tests on a fresh stack prove each of these, and lint, unit tests and the build pass:

1. Visiting `/` on a fresh install leads to `/setup`. Completing it lands on `/`, logged in, with the user's name in the header.
2. Logging out leads to `/login`, and `/` then redirects to `/login`.
3. A wrong password shows an error and stays on `/login`.
4. After setup, `/setup` redirects to `/login`.
5. After setup, `curl -i localhost:3000/` from the host, without a cookie, gets a redirect to `/login`.

## Out of scope

Teams (T-015), password reset.

## Notes

**Done.** Every criterion is proven by a Playwright test, run on a fresh stack with the brief's commands, twice in a row after rebasing on T-022. Lint, the unit tests (11) and the build pass.

1. `e2e/auth.setup.ts` (the `setup` project): `/` leads to `/setup`; completing it lands on `/` with the user's name in the header.
2. `e2e/auth.spec.ts`: logging out leads to `/login`, and `/` then redirects to `/login?next=%2F`.
3. A wrong password shows "Wrong email or password" and stays on `/login`.
4. After setup, `/setup` leads to `/login`.
5. `curl -i localhost:3600/` (this checkout's port) answers `307` with `location: /login?next=%2F`. A Playwright test checks the same with `maxRedirects: 0`.

Also tested: a cookie the API does not know leads to `/login`; after login the visitor returns to the page asked for, query included. Unit tests cover the button disabled while submitting, the API's messages, the throttled message, a `next` pointing at another site, and mismatched passwords.

**Choices made here:**

- **Redirects live in `src/proxy.ts`**, so they are real HTTP redirects. With Cache Components, a page that redirects after its static shell has streamed sends a 200 and redirects in the browser, which criterion 5 would not accept. Following Next.js's guidance for Proxy, which runs on every route including prefetches, it only checks that the session cookie exists. It calls the API (`GET /setup`) only for `/login` and `/setup`.
- **An invalid session** is caught by `getCurrentUser()` in the `(app)` layout, which streams the user menu behind `<Suspense>` and redirects to `/login` on a 401. That path cannot keep `?next=`, because a layout does not know its URL. It happens only when a session ends while its cookie remains, for example after a database reset.
- **A logged-in visitor on `/login` sees the form.** The cookie does not prove a valid session, so sending them to `/` could loop.
- **The forms are client components that call `/api`**, so the API's `Set-Cookie` reaches the browser through T-013's forwarding. Login goes on with `router.replace(next)`, where `next` must be a path on the dashboard (not `//host` or `/\host`), else `/`. Logout does a full page load, the only way to clear the whole client cache; the lint rule against it is disabled on that line with the reason.
- **A throttled login (429)** shows "Too many failed attempts" with the API's message, which says when to try again.
- **Hydration:** forms use `method="post"` and keep their submit button disabled until `useHydrated()` is true; the user menu's trigger does too. Found when Playwright clicked before hydration and the setup form submitted natively as a GET, with the password in the URL.
- **`allowedDevOrigins: ["web"]`** in `next.config.ts`. `next dev` refused its scripts to the e2e browser, which uses the host `web`, so pages never hydrated there. T-013's smoke test passed anyway because it only reads server-rendered text.
- **Tests:** the account is in `e2e/test-user.ts` and its state in `e2e/.auth/admin.json`. Specs that log out first log in on their own, so the shared session survives.
- **shadcn/ui** `card`, `label`, `field`, `alert` and `dropdown-menu` were added; none needs a new package, so the lockfile is unchanged. Page titles use the template `%s · Zill`.
- **After T-022**, `dc down -v` is safe again: a dry run listed only this checkout's volumes. The brief keeps it in the fresh-stack commands.

**Outside the web area:** nothing.

**Proposed for the api area:** describe the error body (`{ statusCode, message, error }`, where `message` may be a list) in `openapi.json`. The web could then type errors instead of reading `message` defensively in `apiErrorMessage`.

**For T-015:** new pages go in `src/app/(app)/`. `getCurrentUser()` already returns `teams`, which the "create your first team" flow can use; call it behind `<Suspense>`. Forms follow the hydration rule in the brief.
