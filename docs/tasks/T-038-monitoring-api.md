---
id: T-038
title: Metrics, alerts and notifications in the API
area: api
status: done
depends_on: [T-037]
---

# T-038: Metrics, alerts and notifications in the API

## Goal

The dashboard can chart servers and instances, and the team hears about failed builds, unreachable servers, and servers running out of disk or memory: in Zill, and through a webhook if it wants.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md)
- T-037's `Metric`
- [open.md](../decisions/open.md): decision 26

## Deliverables

- **Metrics endpoints:** `GET /teams/:teamId/servers/:serverId/metrics?range=1h|24h|7d` and the same for an instance, returning points averaged into at most 120 buckets.
- **Notifications:** an entity (team, kind, severity, message, link, created at, read by users) and endpoints to list (newest first, with an unread count), mark read and mark all read.
- **Alerts** (the default rules of decision 26), raised by a small `Alerts` service the engine calls:
  - a build or bootstrap failed;
  - a server became unreachable, and again when it recovers;
  - disk above 90 % or memory above 90 % on three collections in a row, and again when it drops below.
  One open alert per server and kind: it is not repeated until it has recovered.
- **Team webhook:** owners set a URL (HTTPS, or HTTP to a private address in development) in the team settings; each notification is POSTed as JSON `{ text, kind, severity, link }` with an `X-Zill-Signature` HMAC-SHA256 of the body using a per-team secret shown once. Delivery is a job with three retries.

## Acceptance criteria

End-to-end tests prove each of these, and the API's tests, lint and OpenAPI check pass:

1. Metrics come back averaged into buckets for each range.
2. A failed build creates one notification; a second failure of the same build does not duplicate an open server alert, but does notify about the build.
3. Three high-disk collections create one alert; recovery creates one "resolved" notification.
4. The webhook receives the notification with a valid signature (a test HTTP server stands in for Slack).
5. Notifications are per team: another team's user sees none of them.

## Out of scope

Email, per-user notification preferences.

## Notes

**Done.** All five acceptance criteria are proven by `test/monitoring.e2e-spec.ts`, with the webhook address check unit-tested; the API's suite has 108 tests.

**Choices made here:**

- **Metrics** are averaged in SQL into buckets of range ÷ 120. An instance's CPU is the rate between consecutive cumulative readings, in cores.
- **Alerts:** a partial unique index (`UQ_alerts_open`) keeps one open alert per server and kind, and `INSERT … ON CONFLICT DO NOTHING` / `UPDATE … RETURNING` decide whether to notify, so repeats and races never double up. Disk and memory open after three readings above 90 % and resolve when the latest drops to 90 % or below.
- **`AlertsService` is the contract the engine calls:** the bootstrap job reports failed runs, and the collector reports reachability changes and evaluates usage after each reading. (T-021's deploy and remove jobs must call `runFailed()` too when they merge.)
- **The webhook** is set with `PUT /teams/:teamId/webhook` (owners), which returns a new secret once; `DELETE` removes it. Deliveries are BullMQ jobs with three attempts and exponential backoff, sign the body with `X-Zill-Signature: sha256=…`, refuse redirects, and time out after 10 seconds.
- **Against server-side request forgery:** in production, delivery requires HTTPS and refuses URLs that resolve to private, loopback, link-local or carrier-grade NAT addresses. A DNS change between check and request remains possible; pinning the resolved address is the upgrade if that matters.
- **OpenAPI:** `teamId` is now typed `string` and `logOffset` `number` (both from the web agent's notes).

**Outside my area:** the engine's bootstrap job, collector, processor and workers module call `AlertsService` and `NotificationDelivery`; `jobs.ts` gains `notification.deliver`.

**For the next agents:** T-039 reads `GET …/servers/:id/metrics`, `GET …/instances/:id/metrics`, `GET …/notifications` and `PUT …/webhook`.

