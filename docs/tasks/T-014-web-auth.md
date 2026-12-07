---
id: T-014
title: Setup, login and logout pages
area: web
status: todo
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
