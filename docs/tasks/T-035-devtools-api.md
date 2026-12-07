---
id: T-035
title: Logs, caught mail and the web shell in the API
area: api
status: todo
depends_on: [T-033, T-034]
---

# T-035: Logs, caught mail and the web shell in the API

## Goal

The dashboard can show an instance's Odoo log, the mail it sent, and a shell on it.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md)
- T-034's `SshExec` and `ShellSessions`, T-033's Mailpit
- [open.md](../decisions/open.md): decisions 11 and 25

## Deliverables

Under `/teams/:teamId/instances/:instanceId` (the instance's team checked by the guard):

| Method and path | Who | Does |
|---|---|---|
| `GET /log?lines=200` | everyone in the team | The last lines of the instance's Odoo log (`journalctl -u zill-odoo@<id>`), at most 2000 |
| `GET /mail` | everyone | Caught mail tagged with the instance: sender, recipients, subject, time; 404 for production |
| `GET /mail/:messageId` | everyone | One message: headers, text and HTML (the HTML is returned as data; the dashboard shows it sandboxed) |
| `POST /shell` | owners and admins; developers too on development and staging | Opens a session; returns its id |
| `GET /shell/:sessionId/output` | the session's opener | A server-sent event stream of output (base64 chunks), starting from `?offset=` |
| `POST /shell/:sessionId/input` `{ data }` | the session's opener | Sends input (base64, at most 64 KB) |
| `DELETE /shell/:sessionId` | the session's opener | Ends it |

- Sessions belong to the user who opened them; anyone else gets 404.
- The `/api` forwarding in the dashboard must pass the event stream through unbuffered; check it and note in Notes if the web area must change anything.

## Acceptance criteria

End-to-end tests against the test server prove each of these, and the API's tests, lint and OpenAPI check pass:

1. The log endpoint returns lines from a test unit's journal (the test may stand in a small systemd unit named like an instance's).
2. The mail endpoints list and return a message that the test placed in Mailpit with the instance's tag; another instance's mail is not listed.
3. A developer gets 403 opening a shell on a production instance and can open one on a development instance; another user gets 404 on someone else's session.
4. Input `echo zill-ok\n` produces output containing `zill-ok` on the event stream.

## Out of scope

The dashboard (T-036).

## Notes
