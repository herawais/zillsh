# M14: Slack and webhook alerts: design

Status: approved by the owner on 2026-12-11 ([decision 0006](../../decisions/0006-alert-destinations.md)), after a builder check.

**This text is the design.** There are no mockups. Build what it says. For anything it doesn't say, follow the kit and the area briefs. When you need a choice this text doesn't make, and a user would notice it, stop and ask the coordinator.

## Why

- **The owner asked for Slack alerts on 2026-12-09.** Today each team has one webhook, in Zillsh's own signed JSON. Slack can't read that without a relay.
- **Teams want different alerts in different places,** for example production problems in `#prod-alerts` and every update in `#deploys`.
- **Today a failing webhook fails silently.** After three retries the delivery is dropped, and nobody sees why.

**Success looks like this:** an owner pastes a Slack incoming-webhook URL, ticks the events they want, presses "Send test", and sees the message in Slack. When delivery breaks later, the destination says so in the dashboard.

## Goals, non-goals, anti-goals

**Goals**
- Several destinations per team. Each is Slack-format or signed JSON.
- Each destination chooses its events, and can take only events about Production instances.
- New success events: update succeeded, backup succeeded, restore succeeded, server ready.
- A "Send test" button, and the last delivery's result on each destination.
- Webhook URLs encrypted at rest, and never shown again in full after saving.

**Non-goals**
- No other chat formats: no Microsoft Teams, no Telegram (owner).
- No email.
- No delivery history beyond the last result.
- No per-instance picking.
- No pausing a destination: delete it, then add it again.

**Anti-goals (what would make this a failure even if it works)**
- **The bell fills up with successes,** so its unread count stops meaning "something needs you".
- **A webhook URL or secret appears** in a log, an error message, a job payload or an API response after saving.
- **The control plane can be made to POST to itself or its network.** That matters more now that the native install runs it on the server, next to PostgreSQL and Redis.
- **Alert delivery breaks a run.** An update must succeed even when Slack is down.

## The owner's answers (2026-12-11)

1. **Slack format only.** Two destination types: Slack-format and signed JSON. Slack's incoming-webhook format also works in Mattermost and Rocket.Chat, and in Discord with `/slack` added to its URL, so these need no type of their own.
2. **Filtering by event, plus a Production switch.** Each destination ticks events. Optionally it takes only events about Production instances. Server events always pass that switch.
3. **Successes go to destinations only.** The bell and its unread count keep showing problems and recoveries, as today.

## Approaches

| Approach | Trade-off | Chosen |
|---|---|---|
| **A destinations list.** One record per destination, with its last delivery result. One queued delivery per event and matching destination | Small model. The last error is visible. Matches every owner answer | **Yes** (coordinator's call) |
| A delivery log: one row per delivery attempt, with a history page | Full history, but more storage, pruning and screens than the roadmap asks for | No |
| A Slack URL next to today's single webhook | Cheapest, but can't send production problems to one place and the rest to another | No |

## Words

| Term | Meaning |
|---|---|
| **Destination** | Where a team's notifications are sent: a Slack-format or signed JSON webhook, with the events it takes. Replaces the team's single webhook |
| **Notification** | As today: something the team should know. Now also a success, which reaches destinations but not the bell |

`docs/architecture/domain-model.md` (api) gets the new term.

## Events

Every event is a notification with a kind. Today's single `run_failed` kind is split by playbook, so a destination can choose among the kinds.

| Kind | When | About | In the bell | Ticked by default |
|---|---|---|---|---|
| `update_failed` | An instance's update (`instance_deploy`) failed | instance | yes | yes |
| `update_succeeded` | An update succeeded, any trigger, creation included | instance | no | no |
| `backup_failed` | A backup failed | instance | yes | yes |
| `backup_succeeded` | A backup succeeded, scheduled or manual | instance | no | no |
| `restore_failed` | A restore failed | instance | yes | yes |
| `restore_succeeded` | A restore succeeded | instance | no | no |
| `removal_failed` | An instance's removal failed | instance | yes | yes |
| `bootstrap_failed` | A server's bootstrap failed | server | yes | yes |
| `server_ready` | A server's bootstrap succeeded | server | no | no |
| Server problems | `server_unreachable`, `disk_high`, `memory_high`, and their recoveries, as today | server | yes | yes |

- **Server problems are one choice on a destination.** Ticking it sends all six kinds: the three problems and their three recoveries.
- **Old `run_failed` rows stay as they are.** Nothing rewrites past notifications.
- **The bell decides by kind.** It lists only the kinds marked "yes" above, plus old rows. Its unread count does the same. How to mark this (a column, or a list of kinds) is the builder's call.
- **Messages stay short and specific,** like today's: "Update of shop succeeded (push, 3 commits)", "Server prod-eu-1 is ready". The wording is the builder's.
- **How a success is caught** (coordinator's call, after the builder check):
  - Each engine job raises its own success in its success branch, after it has recorded the success: the update's bookkeeping, the backup's status and size, the server's `ready` status.
    - That's the update and the backup, and also the restore, in `backup-jobs.ts`, and the bootstrap.
    - This lets a message use that data, and nothing goes out if the bookkeeping throws.
    - The job passes what the event is about, the instance or the server, since a restore's run has no link to its instance.
  - The api method it calls catches and logs its own errors, so it can never fail a job.
  - Failures keep their current call sites. A restore's failure call also passes its instance, so the Production switch filters restores too.
  - A single hook in `PlaybookRuns.finish` was considered and dropped: it runs before each job's bookkeeping, and can't find a restore's instance.

## Destination

| Field | Rule |
|---|---|
| id | uuid |
| team | Required. Every query is scoped to it |
| name | 1 to 60 characters, unique in the team, for example `#prod-alerts` |
| type | `slack` or `webhook` |
| url | Required, at most 500 characters. **Encrypted with SecretBox.** Never returned after saving |
| urlHint | Plain text, shown in place of the URL: scheme, host, and the URL's last 4 characters, for example `https://hooks.slack.com/…/x9Qa` |
| secret | `webhook` type only: 32 random bytes as hex, generated by the API, encrypted, shown once in the create response |
| events | A non-empty set of choices from the events table: the nine kinds, plus `server_problems` |
| productionOnly | Boolean, default false. When true, an event about an instance passes only if that instance has Production on when the event is raised. Server events always pass |
| lastSuccessAt | When a delivery last succeeded, or null |
| lastFailureAt, lastError | When a delivery last failed after all its retries, and why, or null |

- **At most 10 destinations per team.**
- **`lastError` is short and never holds the URL,** its query string, or the response body. For example:
  - `Answered 404`
  - `Timed out after 10 s`
  - `Could not connect`
  - `Points at a private address`
  - `Must use HTTPS`
- **A later success doesn't clear the last failure.** The dashboard shows whichever is newer, with its time.
- **Changing the URL keeps the secret.** No secret rotation: delete the destination and add it again.

## Who can do what

- **Owners** add, edit, test and delete destinations. Today only owners set the webhook.
- **Admins** see the list read-only: names, types, URL hints, events, the Production switch and the last results.
- **Developers** see a sentence that notifications show in the bell, as today.
- **No role ever sees a full URL or a secret after saving.**

## API

All paths are under `/teams/:teamId/destinations`, follow the API's existing conventions, and are documented in `openapi.json`.

| Method and path | What |
|---|---|
| `GET /` | The list, for owners and admins |
| `POST /` | Owner: create. Checks the URL (below). The response includes `secret` once, for `webhook` |
| `PATCH /:id` | Owner: change the name, events, Production switch, or URL (optional; when given, checked again and the hint updated) |
| `DELETE /:id` | Owner: delete. Its queued deliveries find no destination and do nothing |
| `POST /:id/test` | Owner: send a test message now, not queued, with one attempt. Answers `{ ok, error }` and records the result like a delivery |

- **Today's endpoints go:** `PUT` and `DELETE /teams/:teamId/webhook` are removed, and so is `webhookUrl` on the team.
- **One migration moves the existing webhook into the list:**
  - Every team with a webhook URL gets a `webhook` destination named "Webhook", with its URL now encrypted and its existing secret.
  - It takes every event that is in the bell, which is what it gets today.
  - The migration then drops the team's two columns.
  - URLs move as they are. Today's save never checked them, so some may be plain HTTP or private. In production those then fail delivery, and the destination shows why in `lastError`.
  - It needs `ZILL_SECRET_KEY` to encrypt the URL. If the migration can't get the key, the builder may move the rows in a startup step instead; say which in Notes.

## Delivery

- **One job per notification and matching destination.**
  - `NOTIFICATION_DELIVER`'s payload becomes `{ notificationId, destinationId }`.
  - This is an engine contract change in `jobs.ts`. The api task may make it, since only the api queues the job.
  - Retries: 3 attempts, exponential from 5 s, as today. When the last attempt fails, record `lastFailureAt` and `lastError`.
- **Matching:** the notification's kind is among the destination's events, or is a server problem with `server_problems` ticked. Then, when `productionOnly` is on, the event must be about a Production instance, or about a server.
- **Bodies:**
  - **`webhook`:** today's JSON body, `text`, `kind`, `severity`, `link`, `createdAt`, plus `url`: the absolute dashboard address, `ZILL_PUBLIC_URL` plus `link`. It's signed with `X-Zill-Signature: sha256=<hmac>` as today.
  - **`slack`:** Slack's incoming-webhook format. A `text` fallback, plus a block with the message and an "Open in Zillsh" link to the absolute address.
    - The severity shows as a word, for example "Failed" or "Recovered". The exact layout is the builder's.
    - `&`, `<` and `>` in names are escaped as Slack requires.
    - No `channel` or `username`: the URL decides them.
  - **The test message** is the same shape, and says it is a test from Zillsh for the team.
- **Target rules,** checked when saving and on every delivery or test:
  - **Production:** HTTPS only, for any host, so Mattermost and others work. No private, loopback or link-local addresses:
    - today's list in `delivery.ts`
    - plus the IPv4-mapped IPv6 form (`::ffff:a.b.c.d`) of every IPv4 range in it. Today's mapped rule covers only 127, 10, 192.168 and 169.254, so 172.16/12, 100.64/10 and 0/8 are missing.
  - **The address checked is the address connected to.** Resolve the host once, refuse a private address, then connect to that address. TLS still verifies the host name. Today's code resolves twice, which a DNS answer that changes in between could abuse.
  - **No redirects,** and a 10 s timeout, as today.
  - **Development** (not production) allows any address and plain HTTP, as today, for local test receivers.
- **The success hook never blocks a run.** Raising an event only records a notification and queues jobs. A queue error is logged, not thrown.

## Dashboard

The team's Settings → Notifications page is rebuilt with the kit. It keeps the page's place in the settings navigation.

- **The list.** Each destination shows:
  - its name
  - its type, "Slack" or "Webhook"
  - its URL hint
  - its events, as a short summary such as "4 events"
  - a "Production only" badge when on
  - its last result: "Delivered 5 min ago", or the error in the destructive tone, "Failed 2 h ago: Answered 404"

  With none, an empty state says notifications show in the bell only, and offers "Add destination".
- **Add destination**, a dialog with:
  - the type, Slack or Webhook. Under Slack, a line that Mattermost, Rocket.Chat and Discord's `/slack` URLs work too.
  - the name and the URL
  - the events as checkboxes, grouped into Problems and Successes, with the defaults from the events table
  - the "Production instances only" switch

  After creating a Webhook, the secret is shown once with a copy field, as today.
- **Edit:** the same dialog without the type. The URL field is empty, with the hint as its placeholder; leave it empty to keep the URL.
- **Send test:** a button on each row. It shows the result as a toast, and the row's last result updates.
- **Delete:** with a confirmation naming the destination.
- **Admins** see the list without the buttons. **Developers** see the sentence.

## Testing (lean mode)

- **T-074 (api):**
  - **Unit tests:**
    - matching, the Production switch and server problems
    - the Slack body and its escaping
    - the URL hint
    - the target rules, including connecting to the checked address
  - **API e2e:**
    - create, list, edit, delete and test, by role
    - the URL not stored in plain text
    - the secret shown once
    - the migration of an existing webhook
    - delivery to a local receiver in development, and `lastError` after the retries fail
    - successes not in the bell
  - **The three deploy specs covering the jobs it edits, once, at the end:**
    - `server-bootstrap.spec.ts`
    - `instance-jobs.spec.ts`
    - `backup-jobs.spec.ts`, which covers restores

    Each job still succeeds, and its success notification is recorded. No other deploy spec runs.
- **T-075 (web):**
  - **Unit tests:** the page and the dialog.
  - **Browser tests:** add, edit, test (against an address that refuses, showing the error), delete, the secret shown once, and admins' read-only view. They replace today's webhook test in `e2e/monitoring.spec.ts`.
  - **Then the full browser suite, once:** M14's full run.

## Left to the builder

- Where the code lives in the api (the monitoring module is fine), and the table and column names.
- How the bell knows a kind is in the bell.
- Message wording, and the Slack block layout.
- How the checked address is pinned (an undici dispatcher with a `lookup`, or `node:https` with `lookup`), as long as the TLS host name is still verified.
- The dashboard's exact layout, within the kit.
