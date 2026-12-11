---
id: T-074
title: Alert destinations, delivery and the new events in the API
area: api
status: todo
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
