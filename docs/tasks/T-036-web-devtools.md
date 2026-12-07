---
id: T-036
title: Logs, mail and shell in the dashboard
area: web
status: todo
depends_on: [T-023, T-035]
---

# T-036: Logs, mail and shell in the dashboard

## Goal

On an instance's page, a team reads its Odoo log, its caught mail, and works in a shell on it. Its Playwright test is the end-to-end check of M5.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-035's endpoints

## Deliverables

- **An instance page** with tabs: Log (refreshing every 2 seconds while open, newest at the bottom), Mail (list and message; HTML in a sandboxed iframe with scripts and network blocked), Shell (xterm.js, connected to the session's event stream and input endpoint; closing the tab ends the session).
- The tabs a user may not use are not shown (Mail on production, Shell for developers on production).

## Acceptance criteria

Playwright tests on a fresh stack prove each of these, and lint, unit tests and the build pass:

1. On a deployed development instance, the Log tab shows Odoo's startup lines.
2. A password reset requested on the instance's login page appears in the Mail tab, and its message opens.
3. In the Shell tab, typing `whoami` shows the instance's user.

## Out of scope

Monitoring (M6).

## Notes
