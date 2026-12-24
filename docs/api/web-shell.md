# Web shell, logs and caught mail

All under `/teams/:teamId/instances/:instanceId`. The REST parts are in `openapi.json`; this page covers what OpenAPI cannot describe: the shell's event stream.

## Shell

1. `POST /shell` with `{ "cols": 120, "rows": 32 }` (both optional) returns `{ "sessionId" }`. Owners and admins may open one on any instance; developers on development and staging only (403 on production). 429 when too many shells are open on this Zillsh. 409 with `code` `stopped` ("Start the instance first") on a stopped instance (T-089).
2. `GET /shell/:sessionId/output?offset=N` is a server-sent event stream (`text/event-stream`):
   - `event: output` with `data: {"data": "<base64 bytes>", "offset": <number>}`. `offset` is where the next byte starts: to reconnect without repeats or gaps, pass the last `offset` you saw.
   - `event: end` with `data: {"offset": <number>}` once the shell has ended; the stream then closes.
   - A comment line (`: ping`) every 15 seconds keeps proxies from closing an idle stream.
   The first event replays what the session kept from `offset` on (up to the last 1 MB), so a reader that connects late sees the prompt.
3. `POST /shell/:sessionId/input` with `{ "data": "<base64>" }` (at most 64 KB before encoding) sends keystrokes: 204, or 409 once the shell has ended.
4. `DELETE /shell/:sessionId` ends it: 204.

A session belongs to the user who opened it, on that instance, in that team: anyone else, or the same user through another instance's URL, gets 404. The shell runs as the instance's own Linux user (`sudo -iu zill_<id>`), never as root. It ends after 15 minutes without input, after 2 hours in all, or when the API stops. An ended session can still be read for a minute.

The browser's `EventSource` sends cookies on the same origin, so `new EventSource('/api/teams/…/output?offset=0')` works through the dashboard's `/api` forwarding.

## Log

The instance's Odoo service journal (`zill-odoo@<id>`), read with `journalctl` over SSH. Every role may read it.

`GET /log` returns `{ "lines": [...], "cursor": "s=…" | null }`, oldest line first, as `journalctl -o short-iso` prints them; a multi-line entry keeps its indented lines after it. Poll it to follow the log (open decision 22). Its parameters, each optional (T-089):

| Parameter | What |
|---|---|
| `lines` | 1 to 2000: how many entries. 200 when left out, 2000 with `before` |
| `before` | A `cursor` this endpoint returned: the entries before it, for **Older lines**. Send it URL-encoded (it holds `;` and `=`). At most 256 characters, of the form journalctl prints (`s=…;i=…;b=…;m=…;t=…;x=…`, hex fields) |
| `grep` | Only entries matching it, searched on the server: `journalctl --grep`, a PCRE2 regular expression, case-insensitive when it is all lowercase. 1 to 200 characters, no control characters. It reaches journalctl as one argument, never through a shell |

- **`cursor`** is the oldest line's: pass it as `before` for the page before. It is null when the page has fewer entries than asked, so nothing older is left (with `grep`, nothing older matches). With `grep` and `before` together, Older lines pages through the matches.
- **400:** a parameter outside its limits or an unknown one; `grep` that isn't a valid regular expression ("grep is not a valid regular expression: Bad pattern …", journalctl's own words); `before` journalctl can't seek to. No match is 200 with no lines.
- **503:** the server could not be reached.

`GET /log/download?range=1h|24h|7d` streams the log of the last hour, day or week as a file: `text/plain; charset=utf-8`, `Content-Disposition: attachment; filename="<instance name>-<range>.log"`, oldest line first (`journalctl --since=-1h`, and so on). It stops at 50 MB, oldest lines first, and then ends with the line "-- Zillsh: the download stopped at 50 MB. … --"; a server that stops sending ends it with "-- Zillsh: the download stopped: the server stopped sending the log --". A missing or other `range` is 400; 404 and 409 come before any byte, as JSON.

## In the cluster

An instance in the cluster (T-140) has the same endpoints, answers, roles and limits. What differs:

**Log**, from the instance's Odoo pods:

- **`pods`**, which a server's answer doesn't have, names the pods it was read from. A pod's log goes with the pod: a restart, an update or a Stop starts it anew. An empty list means that no pod is there, so no log either.
- **`lines`** have the same form, with the pod's name in place of the host. A container that restarted in its pod also gives the log it ended with; the one before that is gone. Kubernetes keeps about 10 MB of each.
- **`cursor`** is `t=<time>`, only good for the cluster; a journal's cursor there, or this one on a server, is a 400. Pages go by time, across pods: no line is twice, none is missing. Lines of one very time stay together, so a page can hold a few more than asked. One with very long lines holds fewer, and still has a cursor.
- **`grep`** is plain text, not a regular expression, so no pattern is refused. It ignores case when it is all lowercase, as on a server.
- **503:** Kubernetes didn't answer, or a node didn't give a log. The message has the reason.
- **The download** ends early with "-- Zillsh: the download stopped: the cluster stopped sending the log --". It is empty for a stopped instance.

**Shell**, in one of the instance's Odoo pods:

- It runs as Odoo's own user, `odoo` (1000), with the pod's rights: it can write to the instance's data and `/tmp`, not to the release. `psql` opens the instance's database.
- It ends with its pod, so with a restart, an update or a Stop, and like any other after 15 minutes without input, after 2 hours, or when the API stops. What it started ends with it.
- 409 without a `code` when no pod of the instance is running, and 503 when Kubernetes didn't answer or refused.

## Caught mail

Development and staging instances send their mail to the server's mail catcher (Mailpit), tagged `zill_<id>`. `GET /mail` lists the newest 100 messages for this instance; `GET /mail/:messageId` returns one, with `text` and `html`. Production sends real mail, so both answer 404 there. **`html` is untrusted**: show it only in a sandboxed `<iframe sandbox srcdoc>` with no `allow-scripts` and no `allow-same-origin`.
