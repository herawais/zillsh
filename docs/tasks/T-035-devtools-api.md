---
id: T-035
title: Logs, caught mail and the web shell in the API
area: api
status: done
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

**Built:** `src/modules/devtools/`, with the endpoints in the table. The shell's event stream is described in [docs/api/web-shell.md](../api/web-shell.md), for T-036.
- **Log:** `sudo -n journalctl -u zill-odoo@<id>.service -n <lines> -o short-iso` over `SshExec`. The management user reads the journal through sudo, the same way T-037's metrics use systemctl.
- **Mail:** Mailpit's API on the server's 127.0.0.1:8025, reached with `curl` over SSH (no port is opened). The list searches `tag:zill_<id>`. A single message is returned only if it carries this instance's tag, so another instance's message id answers 404, the same as a missing one. Production answers 404: its mail is real, and nothing is caught.
- **Shell:** T-034's `ShellSessions`. A session's owner is `<team>/<instance>/<user>`, so the opener only reaches it through the same team and instance URL, and TeamGuard has checked they are still in the team. Its listener now also receives the offset after each chunk (`onData(chunk, end)`), and the stream sends that offset so a reconnecting reader resumes without gaps or repeats. Input is base64, at most 64 KB before encoding (validated: `@IsBase64`, max length 87,384).
- **Roles:** everyone in the team may read the log and mail. Opening a shell is open to owners and admins on any stage, and to developers on development and staging (403 on production).

**Verified** by `test/devtools.e2e-spec.ts` against the test server, with two stand-in instances: their Linux users, plus a `zill-odoo@<id>` unit that logs a line, using a drop-in on a bootstrapped server or a transient unit on a fresh one.
1. The log returns the instance's line and not the other instance's; `lines=1` returns one line; an unknown id is 404.
2. A message placed in Mailpit with `POST /api/v1/send` and the instance's tag is listed and shown (text and HTML). The production instance's mail list is 404, and its message id through the development instance is 404.
3. A developer gets 403 on production and 201 on development. The owner gets 404 for the developer's session on output and input, and so does the developer through another instance's URL. Invalid base64 is 400.
4. Input `echo zill-$((40+2))-ok; whoami; exit` produces `zill-42-ok` and `zill_<id>` on the stream, which ends with `end` at the last output's offset. Input afterwards is 409.

**For the web area (T-036):** the `/api` route handler already streams the answer's body unbuffered. It does not pass `signal: request.signal` to its `fetch`, though, so when the browser closes an `EventSource`, the API keeps that stream open until the shell ends. Add `signal: request.signal` in `apps/web/src/app/api/[...path]/route.ts`.
