# Web shell, logs and caught mail

All under `/teams/:teamId/instances/:instanceId`. The REST parts are in `openapi.json`; this page covers what OpenAPI cannot describe: the shell's event stream.

## Shell

1. `POST /shell` with `{ "cols": 120, "rows": 32 }` (both optional) returns `{ "sessionId" }`. Owners and admins may open one on any instance; developers on development and staging only (403 on production). 429 when too many shells are open on this Zillsh.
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

`GET /log?lines=200` returns `{ "lines": [...] }`, the last lines (1 to 2000) of the instance's Odoo service journal, oldest first. Poll it to follow the log (open decision 22).

## Caught mail

Development and staging instances send their mail to the server's mail catcher (Mailpit), tagged `zill_<id>`. `GET /mail` lists the newest 100 messages for this instance; `GET /mail/:messageId` returns one, with `text` and `html`. Production sends real mail, so both answer 404 there. **`html` is untrusted**: show it only in a sandboxed `<iframe sandbox srcdoc>` with no `allow-scripts` and no `allow-same-origin`.
