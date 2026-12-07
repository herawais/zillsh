---
id: T-016
title: Servers pages
area: web
status: todo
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
