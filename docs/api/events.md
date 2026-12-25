# Live events and activity

What happens in a team (an update finishing, a server going quiet, a member leaving) reaches every open dashboard tab of that team without a reload. The API writes this contract; the dashboard reads it. The REST parts are in `openapi.json`; this page covers the event stream, which OpenAPI cannot describe.

- `GET /teams/:teamId/activity` lists the **Activity** log: one row per thing that happened, kept 90 days.
- `GET /teams/:teamId/events` is a **server-sent event stream** (`text/event-stream`) of the team's new activity, plus lighter `changed` signals.

Both need a session and membership of the team: anyone else gets 404. Every member, whatever the role, may read both.

## Opening the stream

```ts
const source = new EventSource(`/api/teams/${teamId}/events`);
source.addEventListener("activity", (e) => {
  const activity = JSON.parse(e.data); // an ActivityDto, as GET activity returns it
});
source.addEventListener("changed", (e) => {
  const { kind, id, instanceId } = JSON.parse(e.data);
});
source.addEventListener("reset", () => {/* reload the page's data */});
source.onopen = () => {/* Live */};
source.onerror = () => {/* Reconnecting, or closed: check source.readyState */};
```

The browser sends its cookies on the same origin, and the dashboard's `/api` forwarding streams without buffering and passes `Last-Event-ID` through.

To resume in a **new** `EventSource` (for example after the tab was hidden and its stream closed), pass the last id it saw: `/api/teams/:teamId/events?after=<id>`. When both are sent, the `Last-Event-ID` header wins. Either must be a whole number, else 400.

## Frames

| Frame | `id:` | `data:` | When |
|---|---|---|---|
| `event: activity` | the activity's id | the activity, exactly as `GET activity` returns it | a row was recorded, and on replay |
| `event: changed` | none | `{"kind": …, "id": …, "instanceId"?: …}` | something a page shows changed, without being history |
| `event: ready` | the team's newest activity id, `0` before the first | `{}` | first, on a stream opened without a cursor |
| `event: reset` | the team's newest activity id | `{}` | first, when more than 500 rows were missed |
| `: ping` (a comment) | | | every 15 seconds, so proxies keep the stream open |

Every frame that changes the browser's position carries an `id:`, so `EventSource`'s own reconnect, and `?after=`, always resume from the right place. `ready` exists only to give a fresh stream that position before any activity arrives; most pages can ignore it.

### Activity

```json
{
  "id": "42",
  "kind": "update.succeeded",
  "message": "Update of shop succeeded",
  "link": "/teams/…/instances/k3x9m2pa/updates/…",
  "instanceId": "k3x9m2pa", "relatedInstanceId": null, "serverId": "…",
  "actor": { "id": "…", "name": "Mia" },
  "createdAt": "2026-12-08T12:14:22.363Z"
}
```

- `id` grows with every row (a string: it is a 64-bit number).
- `message` is short, built from names every member can see: instance, repository, server, commit subject, host name. Never a secret, a key, a password or log text.
- `link` is a dashboard path, or null: `/teams/:t/instances/:i/updates/:u` (an update), `/teams/:t/instances/:i` (the instance), `/teams/:t/instances/:i/backups`, `/teams/:t/servers/:s`, `/teams/:t/members`.
- `actor` is who did it, or who queued the job whose outcome this is. Null for pushes, the backup schedule and alerts.
- `relatedInstanceId` is another instance the event touched: the source of a copy, or the instance whose backup was restored into another.

| Kind | Recorded by | Carries |
|---|---|---|
| `update.queued` | api: a click (actor), a push (no actor; the message names the repository and the commit), or a change that queues one (domain, Production, a repository detached, reordered or its branch changed) | instance, server; the copy's source as related |
| `update.started`, `update.succeeded`, `update.failed` | engine: the update's run | instance, server; the copy's source as related. The update that creates the database records `instance.created` instead of `update.succeeded` |
| `update.skipped` | api: a push to a stopped instance, which queues nothing (no actor). "Push to acme/addons (abc1234) skipped: shop is stopped" | instance, server |
| `instance.created` | engine: the first database exists | instance, server |
| `instance.production_changed` | api: an owner switched Production (actor) | instance, server |
| `instance.restarted`, `instance.restart_failed` | engine: the restart's `instance_configure` run (the actor who clicked Restart) | instance, server |
| `instance.stopped`, `instance.stop_failed` | engine: the `instance_stop` run (the actor who clicked Stop). "Stop of shop succeeded", "Stop of shop failed" | instance, server |
| `instance.started`, `instance.start_failed` | engine: the `instance_start` run (the actor who clicked Start). "Start of shop succeeded", "Start of shop failed" | instance, server |
| `instance.logged_in` | api: an owner or admin got a login link (actor). "Ada logged in to shop as admin", the login with its control characters as spaces; never the link | instance, server |
| `instance.removal_queued` | api | instance, server |
| `instance.removed`, `instance.removal_failed` | engine. `instance.removed` names what the removal kept and deleted: "shop removed; database kept as zill_k3x9m2pa_removed_20261213, owned by postgres; filestore kept in /opt/zill/removed/k3x9m2pa-20261213/filestore, owned by root; its 3 backup(s) deleted". A final backup that failed: `instance.removal_failed` "Removal of shop stopped: its final backup failed. It stays as it was" | instance, server |
| `repository.attached`, `repository.detached` | api (actor) | instance, server |
| `submodule_key.added`, `submodule_key.deleted` | api (actor) | none |
| `settings.queued` | api: an owner or admin saved a new version of `odoo.conf` or `requirements.txt` (actor). The message names the file: "Change to odoo.conf of shop queued" | instance, server |
| `settings.applied`, `settings.failed` | engine: the version's `instance_configure` run (the actor who saved it) | instance, server |
| `domains.queued` | api: an owner or admin added, changed or removed a domain, asked to renew its certificate, or applied the domains again (actor). The message names the change: "Domain www.acme.test added to shop", "Main domain of shop now www.acme.test", "Certificate renewal of www.acme.test queued for shop", "Domains run of shop queued"; before the instance has a database it ends ": the update that creates its database applies it" | instance, server |
| `domains.applied`, `domains.failed` | engine: the instance's `instance_domains` run (the actor who changed the domains). "Domains of shop applied", with ", 2 certificates failed" when some failed (the run still succeeded); "Applying the domains of shop failed" | instance, server |
| `backup.queued` | api: a click (actor), the schedule (no actor), or a removal with a final backup (actor: "Final backup of shop queued, before its removal") | instance, server |
| `backup.succeeded`, `backup.failed` | engine | the same |
| `restore.queued` | api | the target instance and its server; the backup's instance as related, when it is another |
| `restore.succeeded`, `restore.failed` | engine | the same |
| `server.edited` | api: an owner or admin edited its name or connection (actor). The message names the fields that changed, never their values: "Server web-1 edited: host, SSH port" | server |
| `server.create_queued` | api: an owner or admin created a server at a provider, or retried its creation (actor). "Creation of server web-1 at Hetzner queued" | server |
| `server.create_failed` | engine: the `server_create` run (the actor who created it). "Creation of server web-1 at Hetzner failed". Its success records nothing of its own: it queues the bootstrap, `server.bootstrap_queued` | server |
| `server.bootstrap_queued` | api, or engine once a creation at a provider succeeded | server |
| `server.bootstrap_succeeded`, `server.bootstrap_failed` | engine | server |
| `server.unreachable`, `server.recovered` | alerts (engine → `AlertsService`) | server |
| `alert.raised`, `alert.resolved` | alerts: disk or memory above 90 %, or back under | server |
| `member.joined` | api: an invite accepted (the actor is the new member) | none |
| `member.removed` | api: removed, or left (the actor is who removed them) | none |

**Toast kinds** (`TOAST_KINDS` in `apps/api/src/modules/activity/kinds.ts`): `update.succeeded`, `update.failed`, `instance.created`, `instance.restarted`, `instance.restart_failed`, `instance.stopped`, `instance.stop_failed`, `instance.started`, `instance.start_failed`, `settings.applied`, `settings.failed`, `domains.applied`, `domains.failed`, `backup.succeeded`, `backup.failed`, `restore.succeeded`, `restore.failed`, `alert.raised`, `server.unreachable`. Queued kinds, `update.skipped`, and the echoes of a click (`instance.production_changed`, `instance.logged_in`, `repository.attached`, `repository.detached`, `server.edited`), update the page and toast nothing.

### Changed

A `changed` frame says "refetch what shows this". It carries no id and is never replayed, because a page reloads its data once on every (re)connect anyway.

| `kind` | `id` is | Sent when |
|---|---|---|
| `instance` | the instance's id | its status changes (engine), its main domain or Production changes, or its removal, a restart, a Stop or a Start is queued (api), or a settings, restart, Stop, Start or domains run ended (engine: `managedConf` may have changed, and the URL turns `https` once the main domain has its certificate) |
| `domains` | the instance's id | its domains change, a domains run is queued or ends, an update or settings run recorded certificates, or Check DNS or the daily probe stored something: refetch `…/instances/:id/domains` |
| `update` | the update's id, with `instanceId` | its current step changes, at most every 3 s (engine) |
| `repository` | the repository's id, with `instanceId` | it is attached, changed, reordered or detached (api), or an update deployed it (engine) |
| `settings` | the settings version's id, with `instanceId` | a version of `odoo.conf` or `requirements.txt` is saved (api), or its run applied it or failed (engine): refetch the instance's settings files |
| `server` | the server's id | its status changes during a creation at a provider or a bootstrap (engine), it is created or its creation retried (api), or it is edited (api) |
| `backup` | the backup's id | its status changes (engine), or a removal deleted it (engine, T-089), or it was deleted with its storage (api or engine, T-093) |
| `backup_storage` | the storage's id | it is added, changed, tested with a new host key recorded, or removed (api), or its `backup_folder` run ended (engine), T-093: refetch `…/backup-storages`. An instance picking a storage sends `instance` |
| `notification` | the notification's id | a notification for the bell is raised: refresh the bell. Never for a success, which reaches destinations only |
| `member` | the user's id | a member is removed or leaves |

## Replay and reset

On connect the stream subscribes first, then sends:

1. With a cursor (`Last-Event-ID` or `?after=`): every row of the team after it, oldest first. If more than **500** rows were missed, one `reset` instead, carrying the newest id: reload the page's data, as on a first load.
2. Without a cursor: `ready`, carrying the newest id.
3. Then live events, as they happen. Events that arrived during the replay are held back and sent after it, without repeats, so nothing falls between the two.

Activity outlives the instance it names (no foreign key), but rows older than 90 days are pruned: a cursor older than that replays what is left.

## Closing and errors

The API ends the stream when:

- the user is no longer a member of the team: it re-checks every 60 seconds, and at once when a member is removed (`changed` `member`). The browser's reconnect then gets 404, and `EventSource` stops.
- Redis drops, or the API stops. `EventSource` reconnects by itself with `Last-Event-ID` and replays what it missed.

Errors come before the stream starts, as JSON with the status:

| Status | Why |
|---|---|
| 400 | `Last-Event-ID` or `after` is not an activity id |
| 404 | not logged in to this team, or not a member |
| 429 | this user has **10** streams open, or this API process has **1,000** |
| 503 | Redis could not be reached |

`EventSource` does not retry after a non-200 answer: its `readyState` becomes `CLOSED`, and the page has to open a new one (with a pause, and `?after=`).

The caps count per API process. Over plain HTTP/1.1 a browser holds at most 6 connections per origin, so a page keeps one stream per visible tab (see the design).

## The activity list

`GET /teams/:teamId/activity?instanceId=&kind=&q=&before=&limit=&offset=`, newest first, a paginated list (see [README.md](README.md#paginated-lists)):

- no filter: the whole team
- `instanceId`: the instance's rows, rows naming it as related, and its server's server-level rows (alerts, bootstrap: rows with a server and no instance)
- `q`: rows whose message contains it, ignoring case
- `before=<id>`: only older rows, to load more at the bottom. `offset` is ignored with it, and `X-Total-Count` counts the rows older than it, so more remain while the total exceeds the rows loaded
- `limit`: 1 to 100, 25 when left out

Every filter stays inside the team.

## Filtering the activity list

`GET /teams/:teamId/activity` also takes `?kind=`: one kind (`update.failed`) or a group, the part before the dot (`update`, `instance`, `repository`, `settings`, `domains`, `backup`, `restore`, `server`, `alert`, `member`). It combines with `instanceId`, `q` and the paging parameters, and applies before `X-Total-Count`.
