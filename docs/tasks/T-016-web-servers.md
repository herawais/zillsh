---
id: T-016
title: Servers pages
area: web
status: done
depends_on: [T-011, T-015]
---

# T-016: Servers pages

## Goal

From the dashboard, a team adds a server, installs Zill's key on it, confirms its host key, and watches it bootstrap until it is ready. Its Playwright test is the end-to-end check of M1.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-009's endpoints, T-011's outcomes
- [overview.md](../architecture/overview.md): flow "Add a server"
- [open.md](../decisions/open.md): decision 17 (server access)

## Deliverables

- **Servers list** at `/teams/[teamId]/servers`: name, host and status, with the status in words as well as color.
- **Add server**, step by step:
  1. Name, host, port (22) and SSH user.
  2. Zill's public key with a copy button, and the command that installs it for that user: `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '<key>' >> ~/.ssh/authorized_keys`.
  3. "Check connection": shows the host key fingerprint and how to confirm it on the server (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`).
  4. "Trust and bootstrap": opens the server's page.
- **Server page:** status, the facts once ready (Ubuntu, Postgres, Nginx and uv versions), and the latest run's log in a monospace panel that follows new lines. The page polls every 2 seconds while a run is queued or running. Owners and admins can bootstrap again and delete the server, with a confirmation. Developers see everything read-only.

## Acceptance criteria

Playwright tests on a fresh stack, with the test server running, prove each of these, and lint, unit tests and the build pass:

1. An owner adds a server for host `testserver`, user `ubuntu`. The test installs the shown public key on the test server over SSH from the `e2e` service, then checks the connection; the fingerprint shown matches `ZILL_TESTSERVER_HOST_KEY`.
2. After "Trust and bootstrap", the log grows on screen and the status reaches "Ready" within 5 minutes, with the four facts shown.
3. A developer in the same team sees the server but no add, bootstrap or delete controls.
4. Deleting the server removes it from the list.
5. With the public key not installed, bootstrapping ends as "Unreachable" with the reason in the log.

## Out of scope

Live streaming over websockets (M2), editing a server's host or user.

## Notes

**Done.** Every criterion is proven by `e2e/servers.spec.ts` on a fresh stack with the test server running. The whole suite (11 tests) passed in 3.3 minutes. Lint, the unit tests (21) and the build pass. The branch starts from `web/T-015-web-teams`, so T-015 must merge first.

1. The owner adds `testserver` with user `ubuntu`. The test installs the public key shown on the page in the test server's `~/.ssh/authorized_keys`, running `ssh` with the dev key from the `e2e` service. "Check connection" then shows a fingerprint equal to `ssh-keygen -lf $ZILL_TESTSERVER_HOST_KEY`.
2. After "Trust and bootstrap", the log is seen growing twice on the server page, and "Ready" appears with the four facts (the bootstrap took about three minutes; the test allows five).
3. A developer, added through the API's invite endpoints, sees the server in the list and on its page, with no "Add server", "Bootstrap again", "Delete server" or "Check connection".
4. Deleting a server through the confirmation dialog removes it from the list.
5. A server whose key was never installed ends "Unreachable", with Ansible's `UNREACHABLE` / `Permission denied` in the log.

Unit tests cover the server view: read-only for developers, polling every 2 seconds that appends only the new part of the log, and stopping when the run ends.

**Choices made here:**

- **Add server** is one page with four steps (the server, installing the key, checking the connection, trusting and bootstrapping). It opens the server's page when the bootstrap is queued.
- **The server page** shows status, facts, the latest run's log, and a Connection card (trusted fingerprint, public key, install command) for everyone. For owners and admins it adds "Bootstrap again" and "Delete server" (with a confirmation dialog). A server whose host key is not trusted yet shows the "Check connection" and "Trust and bootstrap" steps there too, so an abandoned setup can be finished.
- **Polling:** while the server is bootstrapping or its latest run is queued or running, the page asks for the server and for the run with `logOffset`, one request at a time, 2 seconds apart, and appends the new part. The log panel follows new lines unless the reader has scrolled up.
- **Status** is shown in words with an icon, as well as color (`ServerStatus`). Run times are not shown: rendered on the server and again in the browser, they would differ by time zone.
- **`CopyField`**, a read-only field with a copy button, now also serves the invite link in T-015's invite panel.
- **The brief's fresh-stack commands** now always start `testserver`, and the brief notes that text locators need `.filter({ visible: true })`. The developer step first failed on a hidden copy of the servers list, which also has a "Ready" badge.

**Outside the web area:** nothing.

**Contract notes, for the api area (not blocking):** `logOffset` is typed as a string in `openapi.json` (the web sends `String(n)`). `teamId` has a format but no `type: string`, so it is generated as `unknown`.

**M1:** with this task, M1's end-to-end check (criterion 2) passes against the real test server.
