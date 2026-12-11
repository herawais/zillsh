---
id: T-074
title: Alert destinations, delivery and the new events in the API
area: api
status: done
depends_on: [T-073]
---

# T-074: Alert destinations, delivery and the new events in the API

## Goal

A team's notifications go to a list of destinations, Slack-format or signed JSON. Each destination takes the events it chooses, optionally only for Production instances. New success events reach destinations but never the bell. Webhook URLs are stored encrypted, and delivery connects only to the address it checked.

## Context

- [Decision 0006](../decisions/0006-alert-destinations.md) and the M14 spec, [`docs/superpowers/specs/2026-12-11-alert-destinations-design.md`](../superpowers/specs/2026-12-11-alert-destinations-design.md). Build the API side exactly as written: Events, Destination, Who can do what, API, Delivery, and its Testing part.
- `apps/api/src/modules/monitoring/`:
  - `alerts.service.ts`: `notify` and `runFailed`
  - `delivery.ts`: target rules and signature
  - `entities.ts`: Notification
  - `monitoring.controller.ts`: the webhook endpoints and the bell's list
- `apps/api/src/modules/teams/`: the team's `webhookUrl` and `webhookSecret`.
- `apps/api/src/modules/secrets/`: SecretBox.
- `apps/api/src/engine/jobs.ts` (`NOTIFICATION_DELIVER`), `engine/processors/engine.processor.ts` (its dispatch), and the jobs that raise events: `server-bootstrap.ts`, `instance-jobs.ts` and `backup-jobs.ts`.
- `apps/api/test/monitoring.e2e-spec.ts` and `teams.e2e-spec.ts`: today's webhook tests.

**This task edits the engine area, in these places only:**
- the `NOTIFICATION_DELIVER` payload in `jobs.ts`, and its dispatch in `engine.processor.ts`
- one success call in each job's success branch, after the job has recorded its success: the update (`instance-jobs.ts`), the backup and the restore (`backup-jobs.ts`), and the bootstrap (`server-bootstrap.ts`)
- the instance passed along with a restore's failure call

The coordinator allows that, since the api is the only one that queues the job and the engine only calls `AlertsService`. Change nothing else under `src/engine/`.

## Deliverables

1. **Destinations:**
   - The entity and its migration.
   - The endpoints under `/teams/:teamId/destinations`, with roles as the spec says.
   - `openapi.json` regenerated.
   - At most 10 per team.
   - The URL encrypted, with its hint stored in plain text.
   - The secret generated for `webhook` and shown once.
2. **The migration of today's webhook:**
   - Each team's webhook becomes a destination named "Webhook", with its existing secret.
   - It takes every event that is in the bell.
   - Then the team's two columns are dropped.
   - `PUT` and `DELETE /teams/:teamId/webhook` are removed, and so is `webhookUrl` from the team's DTO.
   - If the migration can't encrypt without the key, use a startup step instead, and say which in Notes.
3. **Events:**
   - `run_failed` is split into the five failure kinds.
   - The four success kinds are raised by each job after its own bookkeeping, through an `AlertsService` method that catches and logs its own errors, so it can never fail a job.
   - A restore's events, success and failure, name their instance, so the Production switch applies to them.
   - The bell's list and its unread count show only the kinds the spec marks "in the bell", plus old `run_failed` rows.
4. **Delivery:**
   - One job per notification and matching destination, payload `{ notificationId, destinationId }`, retried as today.
   - Matching by events, server problems and the Production switch.
   - The Slack and JSON bodies as the spec says. The JSON body gains `url`.
   - `lastSuccessAt` is recorded on success. `lastFailureAt` and `lastError` are recorded after the last attempt fails.
   - `lastError` never holds the URL, its query string or the response body.
5. **"Send test":** sends now, with one attempt. It answers `{ ok, error }` and records the result.
6. **Target rules:**
   - In production: HTTPS only, and no private, loopback or link-local addresses, checked on save and on every send.
   - That includes the IPv4-mapped IPv6 form of every IPv4 range, which today's rule only partly covers.
   - The connection goes to the address that was checked, while TLS still verifies the host name.
   - No redirects, and a 10 s timeout.
   - Development allows any address, as today.
7. **Docs:** `docs/architecture/domain-model.md` gets Destination and the new kinds, and `docs/api/README.md` describes the endpoints if it lists endpoints.

## Acceptance criteria

1. **Unit tests:**
   - matching, the Production switch and server problems
   - the Slack body, with its escaping of `&`, `<` and `>`
   - the URL hint
   - the target rules, including that the connection goes to the checked address and a private answer is refused
2. Lint, `tsc`, the unit tests and the build pass.
3. **API e2e:**
   - create, list, edit, delete and test, for owner, admin and developer
   - other teams can't see or touch a destination
   - the database holds no plain-text URL
   - the secret appears in the create response only
   - an existing team webhook is migrated, with its secret, and still delivers
   - delivery to a local receiver in development, with a valid signature for `webhook` and Slack's shape for `slack`
   - `lastError` set after the retries fail
   - a success event reaches a destination but not the bell's list or count

   The whole `test/` suite passes, with no deploy spec.
4. **The three deploy specs covering the edited jobs, once, at the end, on a fresh stack** (with `s3` for backups):
   - `server-bootstrap.spec.ts`
   - `instance-jobs.spec.ts`
   - `backup-jobs.spec.ts`

   Each job still succeeds, and its success notification is recorded, with the instance for a restore. Add those checks to the specs. No other deploy spec runs. If one fails, fix it and rerun only that spec.

## Out of scope

- The dashboard (T-075). Today's webhook component may break until T-075 replaces it. Say so in Notes.
- Microsoft Teams, Telegram, email, delivery history, and pausing a destination.

## Notes

### What I built

All the code is in `apps/api/src/modules/monitoring/`, except the migration and the engine lines listed below.

- **`events.ts`:** the nine kinds, each with what it is about (instance or server) and whether the bell shows it; `SERVER_PROBLEMS` (the six kinds behind `server_problems`); `EVENT_CHOICES`; `QUIET_KINDS` (the four successes); `matches(destination, kind, production)`.
- **`targets.ts`:** the target rules and the network.
  - `isPrivateAddress`: a `net.BlockList` with today's ranges, plus `::ffff:<range>` for every IPv4 range, which `BlockList` compares as bytes, so `::ffff:172.16.0.1` and `::ffff:ac10:1` are both caught. Anything that isn't an IP address counts as private.
  - `resolveTarget(url, production)`: parses the URL, checks the scheme, resolves the host once (an IP literal isn't resolved), and in production refuses it when any address is private. It answers the first address.
  - `post(target, headers, body)`: `node:http(s).request` with a `lookup` that hands back that address, `agent: false` so no pooled socket is reused, `signal: AbortSignal.timeout(10 s)`, no redirect followed, the response body never read. The Host header and TLS's server name stay the URL's host name, so the certificate is still checked against it. No new dependency.
  - `urlHint(url)`.
  - Every failure is a `DeliveryError` with a few safe words. Node's own messages, which name the host and the address, are never kept.
- **`delivery.ts`:** `slackBody`, `webhookBody`, `slackEscape`, `severityWord`, `signature`, and `NotificationDelivery`:
  - `deliver({ notificationId, destinationId }, final)`: throws on failure so BullMQ retries. On success it records `lastSuccessAt`; on the `final` attempt's failure, `lastFailureAt` and `lastError`.
  - `test(destination)`: one attempt, recorded the same way.
- **`alerts.service.ts`:**
  - `notify(…, instanceId)` stores the notification with the instance it is about, signals the bell only for bell kinds, then queues one job per matching destination (`addBulk`, 3 attempts, exponential from 5 s). A queue or lookup error there is logged, not thrown.
  - `runFailed(runId, instance?)` raises the five kinds, and finds the instance from the update, the backup, the name a removal passes or the instance a restore passes.
  - `succeeded(event)` catches and logs everything, so it can never fail a job.
- **`destinations.controller.ts`, `destinations.service.ts`, `destinations.dto.ts`:** the endpoints below.
- **`monitoring.controller.ts`:** the webhook endpoints are gone. The bell's list, its unread count and "read all" leave out `QUIET_KINDS`.
- **Entities:** `Destination` (table `destinations`), and `notifications.instance_id` (varchar 8, no foreign key, like `activities.instance_id`). The team loses `webhookUrl` and `webhookSecret`, and `TeamDto` loses `webhookUrl`.
- **Migration `1796970712176-Destinations.ts`, a TypeORM migration, not a startup step.** It reaches `ZILL_SECRET_KEY` through `loadConfig()`, as `data-source.ts` already does for the CLI, and the app validates its config before it migrates. The key is read only when there is a webhook to move. It is idempotent: `IF NOT EXISTS` on the table, index and column, the move guarded by `hasColumn('teams', 'webhook_url')`, and `ON CONFLICT (team_id, name) DO NOTHING`. TypeORM also runs it in one transaction. Its `down` drops the destinations without putting URLs back, because a plain URL would pass through the CLI's query log.
- **Engine, only where the task allows:**
  - `jobs.ts`: `NotificationDeliverJob` is `{ notificationId, destinationId }`.
  - `engine.processor.ts`: the dispatch passes `final`, `job.attemptsMade + 1 >= job.opts.attempts`, which is BullMQ 6's own test for a last attempt (`Job.shouldRetryJob`).
  - `server-bootstrap.ts`, `instance-jobs.ts` (the update) and `backup-jobs.ts` (the backup and the restore): one `alerts.succeeded(…)` each, after the job's bookkeeping.
  - `backup-jobs.ts`: the restore's `runFailed(runId, instance)`.
  - The three deploy specs: the success checks, and `update_failed` in place of `run_failed`. In `backup-jobs.spec.ts`, also a wait before the removed instance's backup is checked (criterion 4).
- **Tests:**
  - unit: `events.spec.ts` (4), `delivery.spec.ts` (4, the bodies; it used to test the target rules), `targets.spec.ts` (9)
  - e2e: `destinations.e2e-spec.ts` (10, new); `monitoring.e2e-spec.ts` lost its webhook test and expects `bootstrap_failed`; `teams.e2e-spec.ts` no longer expects `webhookUrl`
- **Docs:** `domain-model.md` (Destination, the kinds table, roles, the delivery rules), `docs/api/README.md` (a Destinations section), `docs/api/events.md` (no bell signal for successes), `openapi.json` regenerated.

### The API, for T-075

Every path is under `/teams/:teamId/destinations`. Another team's destination is 404; a member without the role gets 403.

| Method and path | Who | Body | Answer |
|---|---|---|---|
| `GET /` | owner, admin | | 200 `DestinationDto[]`, by name |
| `POST /` | owner | `CreateDestinationDto` `{name, type, url, events, productionOnly?}` | 201 `CreatedDestinationDto`: a `DestinationDto` plus `secret` (64 hex characters for `webhook`, null for `slack`), only here |
| `PATCH /:destinationId` | owner | `UpdateDestinationDto` `{name?, url?, events?, productionOnly?}`; `type` is refused | 200 `DestinationDto` |
| `DELETE /:destinationId` | owner | | 204 |
| `POST /:destinationId/test` | owner | | 200 `DestinationTestDto` `{ok, error}` |

- **`DestinationDto`:** `{id, name, type ('slack' or 'webhook'), urlHint, events, productionOnly, lastSuccessAt, lastFailureAt, lastError, createdAt}`. The three `last*` fields are nullable. No URL and no secret, ever.
- **`events`** is an enum in `openapi.json`. For the dialog's two groups and its defaults:
  - **Problems,** ticked by default: `update_failed`, `backup_failed`, `restore_failed`, `removal_failed`, `bootstrap_failed`, `server_problems`
  - **Successes,** not ticked: `update_succeeded`, `backup_succeeded`, `restore_succeeded`, `server_ready`
- **400s come in two shapes.** A field that fails validation gives class-validator's `message`, an array of strings, as everywhere else. A URL the target rules refuse gives `message` as one string: `Must use HTTPS`, `Points at a private address`, `Could not resolve the host` (production only), or `Must use HTTP or HTTPS`.
- **409:** `A team has at most 10 destinations`, or `Another destination of the team has this name`.
- **`lastError` and `error`** take these words: `Answered <status>` (3xx included: no redirect is followed), `Timed out after 10 s`, `Could not connect`, `Could not resolve the host`, `Certificate not trusted`, `Points at a private address`, `Must use HTTPS`, `Not a valid URL`, and `Could not send` for a fault of Zillsh's own.
- **An address that refuses, for the browser test:** in development any address is allowed, so a closed port on the API's own container, such as `http://127.0.0.1:1/hook`, answers `{ok: false, error: 'Could not connect'}`.
- **Gone:** `PUT` and `DELETE /teams/:teamId/webhook`, and `webhookUrl` on `TeamDto`. **Settings → Notifications uses all three, so it breaks until T-075 replaces it** (see below), and the web client regenerated from `openapi.json` no longer has them. I didn't touch `apps/web`.

### Small decisions (mine)

- **How the bell knows:** a list of the kinds kept out of it (`QUIET_KINDS` in `events.ts`), and the bell's queries use `kind <> ALL(…)`. Old `run_failed` rows, and every kind that isn't a success, stay in. "Read all" skips successes too, and a success sends no live `changed` `notification`, since the bell has nothing new to show.
- **Matching happens when the event is raised,** so Production is read then. Each queued job only sends; a destination deleted meanwhile finds nothing to send to. A job without a `destinationId`, queued before this change, does nothing (otherwise `findOneBy({ id: undefined })` would match any destination).
- **Severity:** successes are `info`. Slack's word comes from the kind first: `Failed`, `Succeeded`, `Ready`, `Test`; otherwise from the severity: `Recovered`, `Critical`, `Warning`, `Info`.
- **Messages:**
  - `Update of shop succeeded (push)`, with the update's trigger, `create` for a creation
  - `Backup of shop succeeded (12.3 MB)`, or `Scheduled backup of …`, the size being database plus filestore, in units of 1000
  - `Restore into shop succeeded`, `Server Box is ready`
  - Failures stay as they were, except a backup's and a restore's, which now name the instance: `Backup of shop failed` (was `Backup on server Box failed`) and `Restore into shop failed`. When there is no instance, the old wording stays.
- **Links:** a backup's or restore's event links to the instance's backups page, a removal's to the instance. The test message links to `/teams/:teamId/settings/notifications` and reads `Test message from Zillsh for the team <name>`, kind `test`.
- **Slack layout:** the fallback `text` holds the word, the message and the `<url|Open in Zillsh>` link, so Mattermost and others, which ignore blocks, still show the link. One `section` block repeats them on two lines. `&`, `<` and `>` are escaped in the message and the URL.
- **URL hint:** the last 4 characters of the path and query, for example `https://hooks.slack.com/…/x9Qa`. A path of 5 characters or fewer is shown whole (`http://127.0.0.1:9999/hook`), no path gives scheme and host only, and a user name or password never shows.
- **Names** are trimmed, must hold a non-space character, and are unique per team, case-sensitive. The limit of 10 is counted under a lock on the team's row, so two creations can't both pass it.
- **On save in development,** only the URL's form and scheme are checked, without DNS, as before. Sending resolves once and pins the address in development too, so tests run the same path.
- **The path parameter is `:destinationId`,** after the API's other routes.
- **`fe80::/10`** in place of today's textual `fe80:` prefix, and `::` is refused.
- **For the owner:** the spec's list didn't cover NAT64 (`64:ff9b::/96`) or 6to4 (`2002::/16`), which can embed a private IPv4 address, nor multicast or 198.18.0.0/15. Added after review, see below.
- **The TLS unit test** makes a certificate with `openssl`, which the dev image has through `ca-certificates`, and trusts it with Node's `tls.setDefaultCACertificates` for that file only.

### Criteria

`dc` is `docker compose -f compose.dev.yml`, compose project `t-074`, run from the worktree. While I built, only lint, `tsc` and the monitoring unit tests ran. The checks below ran once, at the end. Times are local (UTC+3), on 2026-12-11.

1. **Unit tests: pass,** in the run of criterion 2:
   - `events.spec.ts` (4): matching, `server_problems`, the Production switch, the kinds kept out of the bell
   - `delivery.spec.ts` (4): Slack's body and its escaping of `&`, `<` and `>`, the severity words, the JSON body with `url` and its signature
   - `targets.spec.ts` (9):
     - private addresses, IPv4-mapped ones in both spellings
     - HTTPS in production
     - a host refused when any answer is private, resolved once
     - the connection made to the checked address (`receiver.invalid` pinned to 127.0.0.1), with no new lookup
     - no redirect followed, and errors that name no host
     - over TLS, the certificate checked against the host name, not the address
     - the URL hint
2. **Lint, `tsc`, unit tests and build: pass.**
   - **Unit tests:** `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run src/ --exclude "**/instance-jobs.spec.ts" --exclude "**/backup-jobs.spec.ts" --exclude "**/server-bootstrap.spec.ts" --exclude "**/instance-configure.spec.ts"'`, with `postgres redis testserver` up. **32 files, 174 tests passed.** 09:44:43 to 09:48:19, 3 min 36 s, most of it `ansible-runner.spec.ts`.
   - **Lint, `tsc` and build:** `dc run --rm -T dev sh -c 'cd apps/api && pnpm lint && pnpm exec tsc --noEmit -p tsconfig.json && pnpm build'`. oxlint found 0 warnings and 0 errors in 190 files, and `tsc` and `nest build` passed. 09:48:19 to 09:48:45.
3. **API e2e: pass, after starting `s3`.**
   - **First run:** `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run test/'`. 15 files passed; `backups.e2e-spec.ts` failed 5 of its 6 tests. 09:48:45 to 09:49:29.
     - **Cause:** I had started `postgres redis testserver` without `s3`. That spec needs `s3`, as its first lines say, so its storage check failed. No code change.
   - **Rerun:** `dc up -d --wait s3`, then `pnpm exec vitest run test/backups.e2e-spec.ts`. **6 tests passed.** 09:50:01 to 09:50:04.
   - **With the rerun, the suite is 16 files and 133 tests, all passing.**
   - **What `destinations.e2e-spec.ts` (10 tests) covers,** the criterion's list:
     - the webhook moved with its secret, and still verifying
     - create, list, edit, delete and test, for owner, admin and developer
     - another team's 404s
     - validation, a name taken, and the 11th
     - no plain-text URL or secret in any table or job, and the secret only in the create response
     - one job per matching destination; Slack's shape and signed JSON at a local receiver
     - the Production switch, restores included
     - `lastError` only after the last attempt
     - a success at the destination, but not in the bell's list, count or "read all"
     - a deleted destination's job, and a job from before M14, doing nothing
4. **Deploy specs: pass, after one fix to a spec.**
   - **Command:** `dc down -v`, then `dc up -d --wait postgres redis testserver s3`, then `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run src/engine/processors/server-bootstrap.spec.ts src/engine/processors/instance-jobs.spec.ts src/engine/processors/backup-jobs.spec.ts'`. 09:50:22 to 10:10:13, 19 min 50 s.
   - **Results:**
     - `server-bootstrap.spec.ts`: **5 passed**, with `server_ready` recorded.
     - `instance-jobs.spec.ts`: **1 passed** (14 min 54 s), with `server_ready`, and `update_succeeded` for the creation, a push and a manual update.
     - `backup-jobs.spec.ts`: **3 passed, 1 failed,** in "backs up a production instance and restores its data". Both new checks in that test passed: `backup_succeeded` and `restore_succeeded`, each with its instance and the backups link. The failure came after them, at the old check that a removed instance's backup has `instance_id` null. It was still `'sdojtn3y'`.
   - **Cause:** a race in the spec, older than this task.
     - The removal job calls `runs.finish(runId, outcome)` and only then `db.delete(Instance, …)`.
     - The spec polls the run every second, and read `backups` as soon as the run said `success`.
     - T-074 changed nothing in the removal job. `notifications.instance_id` has no foreign key, so it can't block the delete.
     - `server-bootstrap.spec.ts` ran after it and reset `zill_test`, so the database couldn't show what happened.
   - **Fix, in `backup-jobs.spec.ts` only:** that check now waits up to 10 s with `vi.waitFor`, as the spec's other checks do. If the instance were never deleted, it would still fail.
   - **Rerun of that spec only,** on a fresh stack (`dc down -v`, `dc up -d --wait postgres redis testserver s3`): `pnpm exec vitest run src/engine/processors/backup-jobs.spec.ts`. **4 tests passed**, the success notifications and the removed instance's backup included. 10:11:53 to 10:21:39, 9 min 46 s.

Nothing else failed, so nothing else was rerun. No other deploy spec and no browser test ran.

### For T-075 and the coordinator

- **The dashboard's webhook settings break until T-075:** `apps/web/src/components/webhook-settings.tsx` calls `PUT` and `DELETE /teams/:teamId/webhook`, and `apps/web/src/app/(app)/teams/[teamId]/settings/notifications/page.tsx` reads `team.webhookUrl`, all three gone. T-075 should regenerate the web client (`schema.d.ts`) from `openapi.json` first. The `webhookUrl` in the repository components is a repository's, unchanged.
- **Delivery jobs queued before this change** carry only `notificationId`. They now do nothing and complete, so a webhook message in flight during the upgrade is dropped. The migration moved the URLs, not those jobs.
- **For the engine, not done:** the removal job records its run's success before it deletes the instance (`instance-jobs.ts`), so for a moment the run says `success` while the instance is still there. That is what `backup-jobs.spec.ts` tripped on. A client that reloads on the run's end could still see the instance. I only made the spec wait, since the task allows no other engine change.

### After review

- **Address ranges added, as the coordinator asked:** `targets.ts` refuses the IPv4 ranges 224.0.0.0/4, 240.0.0.0/4, 198.18.0.0/15 and 192.0.0.0/24, and the IPv6 ranges ff00::/8, 100::/64 and 2001::/32. Every refused IPv4 range is also refused inside NAT64 (`64:ff9b::<v4>`) and 6to4 (`2002:<v4>::`), on top of `::ffff:`; through NAT64 or 6to4 a public IPv4 host stays allowed. Checked in `dc run --rm -T dev`: `pnpm lint` (0 warnings, 0 errors) and `pnpm exec tsc --noEmit -p tsconfig.json` (passed), then `pnpm exec vitest run src/modules/monitoring/targets.spec.ts`: 10 tests passed, 1 new. 10:25:06 to 10:25:19.
