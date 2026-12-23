---
id: T-140
title: Logs, web shell, metrics and sizes of instances in the cluster
area: engine
status: todo
depends_on: [T-139]
---

# T-140: Logs, web shell, metrics and sizes of instances in the cluster

## Goal

See into an instance in the cluster as into one on a server ([decision 0017](../decisions/0017-instances-in-a-cluster.md), points 6, 22 and 23). One agent does the API's and the engine's part.

## Context

- `modules/devtools/`, `engine/ssh/shell-sessions.ts`, `engine/metrics/`, `modules/monitoring/alerts.service.ts`, `modules/overview/`, `modules/servers/not-a-cluster.ts`; `engine/cluster/`.
- `docs/architecture/cluster-layout.md`, and the stream format doc in `docs/api/`.

## Deliverables

1. **Logs** come from Odoo's running pods, through the same endpoints and answers as today: the newest lines, older pages by cursor, search, and the download with its 50 MB limit. The cursor and the search are checked as strictly as on a server. A container that restarted also shows its last log. What is gone with a pod is gone, and the answer lets the dashboard say so.
2. **A search can't hang the API.** The pattern comes from a person and here runs in Zillsh, not in `journalctl`: it must be safe against patterns made to take forever.
3. **The web shell** opens in an Odoo pod as Odoo's own user, with the same sessions, limits, owner check, resizing and permissions as on a server. It ends when its pod does, and when the API stops. It can't write to the release.
4. **Metrics:** each minute, the CPU and memory of each instance's Odoo pods from `metrics.k8s.io`, stored so the existing charts read them. Without metrics-server they are unavailable, not zero, and the log says it once, not every minute.
5. **The cluster is watched too:** no answer from Kubernetes makes it `unreachable` and raises the alert a server raises, and an answer resolves it. One slow answer is no alarm. It has no load or disk of its own.
6. **Sizes,** daily: the database, by the name its record says, and the filestore, at the lowest priority. A stopped instance has a gap that day.
7. `supports` turns true for logs, shell, metrics and sizes. Whether metrics are there now is told apart from whether they are supported.

## Acceptance criteria

1. `tsc`, lint and unit tests pass, and the e2e files for devtools and monitoring.
2. A spec on the `cluster` service with 17.0: the log's pages have no line twice and none missing; a search; the download; a shell that runs `id`, can't write to the release, is refused to another user, and ends with its pod; a minute's metrics; a size that matches the database and the files.
3. Kubernetes not answering, then answering: one alert, resolved.
4. The specs of the shell, the logs, metrics and sizes on servers pass unchanged.
5. No password or token in a log, an error or an argument.

## Out of scope

- Caught mail and login links (T-141), the dashboard (T-142), several pods per instance (M34), an alert for a volume that fills up.

## Notes
