---
id: T-036
title: Logs, mail and shell in the dashboard
area: web
status: done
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

**Built** (all in `apps/web/`):

- **The instance page** is T-039's (`/teams/[teamId]/projects/[projectId]/instances/[instanceId]`, reached from the branch's name on the project page). It now shows the stage, and its sections are tabs, listed in one place, `instance-tabs.tsx`: Log, Mail, Shell and Metrics (T-039's charts, unchanged). Only the open tab is mounted (Base UI unmounts the others): the log is polled only while its tab is open, closing the Shell tab ends the session, and the charts measure a visible container. A later tab is one more entry in that list.
- **Who sees which tab:** Mail is hidden on production (its mail is real, nothing is caught). Shell is hidden for developers on production (`canOpenShell` in `lib/roles.ts`, mirroring the API's 403). Log and Metrics are for everyone.
- **Log:** `GET /log?lines=200` every 2 seconds, one request at a time, in the shared `LogPanel`. It shows the newest lines at the bottom and follows them unless the reader scrolled up. An error is shown and polling goes on.
- **Mail:** the list (subject, from, to, received) with a Refresh button. Each call is an SSH command on the server, so it does not poll. A message shows its headers, then HTML and Text tabs. The HTML is only ever in `<iframe sandbox="" srcdoc>` (no tokens at all), and the srcdoc starts with `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'">`. I added `form-action 'none'` because `default-src` does not cover forms. A `<meta name="color-scheme" content="light">` keeps a mail on white in dark mode. A `<base target="_blank">` makes link clicks ask for a popup, which the sandbox refuses, so a link in a message opens nothing; the Text tab shows its URL. The sandbox without `allow-scripts` also blocks `<meta http-equiv="refresh">`. The text part is rendered as React text.
- **Shell:** `@xterm/xterm` 6.0.0 and `@xterm/addon-fit` 0.11.0 (pinned, no install scripts, so `pnpm-workspace.yaml` is unchanged), loaded with `import()` in the effect.
  - **Opening:** the size that fits the box is sent with `POST /shell`, then kept, because the API cannot resize a session.
  - **Output:** comes from `EventSource('/api/…/output?offset=N')`, base64 decoded to bytes for `terminal.write`. A lost stream is reconnected by hand from the last `offset`, up to 5 tries, because EventSource's own reconnect would reuse the first URL and repeat the output. On `end`, the tab offers "Open a new shell".
  - **Input:** keystrokes are UTF-8 then base64, sent one request at a time so they stay in order, at most 64 KB each, only to `POST …/input`.
  - **Ending the session:** `DELETE …/shell/:sessionId` (with `keepalive`), once, when the tab closes, when the page is left (Next.js hides the old page with `<Activity>`, which runs effect cleanups), or on `pagehide`. A session that finishes opening after its tab closed is deleted too.
  - The EventSource path is checked against the generated schema (`satisfies keyof paths`), the one call not made through the typed client. That is noted in `apps/web/AGENTS.md`.
- **The `/api` route handler** passes `signal: request.signal` to its upstream `fetch` (T-035's request), so closing an EventSource closes the API's stream. `route.test.ts` proves it with an endless upstream stream that must close when the request is aborted; it fails without the change.

**Verified:** lint, the unit tests (47, of them 18 new: log, mail, shell, tabs, route) and the build pass. On a fresh stack, rebased on main at T-026, `npx playwright test` passes in full (21 tests, 9 minutes); `e2e/devtools.spec.ts` runs in a new `devtools` Playwright project, after `monitor` (whose second bootstrap of the test server must not run meanwhile), on the development instance `e2e/projects.spec.ts` deploys from T-018's fixture at 17.0:

1. The Log tab shows `odoo: Odoo version 17.0` and `HTTP service (werkzeug) running on`. A request made to the instance afterwards, with a unique query string, appears without a reload.
2. In the browser, Odoo's login page at `http://main-sample-addons.zill.test/web/login` (reached through the test server with Chromium's `--host-resolver-rules`) requests a password reset for `admin`. The Mail tab shows "Password reset" to `admin@yourcompany.example.com`, and the message opens. Its frame has `sandbox=""`, its HTML shows inside, and the Text tab shows the `reset_password` link.
3. In the Shell tab, typing `whoami` prints a line that is exactly `zill_<instance id>`. Switching to the Log tab sends `DELETE` (204), and the session then refuses input (409). A second shell is likewise ended by leaving the page for the project.
4. Also: the owner and a developer see Log, Mail, Shell and Metrics on development, and the Metrics tab shows T-039's section. With `main` set to production, the owner sees Log, Shell and Metrics, the developer Log and Metrics, and the API refuses the developer a shell (403). The stage is set back afterwards.

**For criterion 2, outside the web area:** T-018's fixture database has `base` and `zill_sample` only. `mail` is not auto-installed, so neither is `auth_signup`, which depends on it, and `/web/reset_password` answers 404. The test first installs `auth_signup` over JSON-RPC from the instance's own page, as admin with password `admin` (development instances load demo data). Proposed for the ansible area: make `zill_sample` depend on `auth_signup` (or `mail`), so that step can go.

**Worth the owner's attention:** a development instance answers on its public host name with demo data, so its admin logs in with `admin` / `admin`. odoo.sh does the same on development builds, but a self-hosted Zill may want to say so in the docs, or set a random admin password.

**Choices made here:**

- The terminal keeps xterm's dark default theme in both themes. xterm captures Tab (the shell completes with it), so keyboard users leave it with browser shortcuts.
- Tabs are client state, not in the URL; the page opens on Log.
