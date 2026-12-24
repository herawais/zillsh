---
id: T-140
title: Logs, web shell, metrics and sizes of instances in the cluster
area: engine
status: done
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

## Notes

Done on 2026-12-24.

### Results

1. **`tsc`, lint:** clean. All of the API's e2e files, the unit tests of `modules`, `config`, `engine/ssh`, `engine/metrics` and `engine/cluster`: passed, not in one run. In the first, 13 of 575 tests failed, all for want of the S3 store and of a bootstrapped test server, which I hadn't started. With both, `backups`, `backup-storages` and `devtools` passed (24).
2. **`cluster-tools.spec.ts`** (new, on the `cluster` service, 17.0, about 8 minutes, most of it the first build): 4 of 5 tests passed at first. The log's test asked for 20 lines of an Odoo that had printed 17. It now has the pod print 300 lines at once and one of 40,000 characters; run again with the one after it, both passed. It covers:
   - pages of 20 lines equal to what Kubernetes has, in order, none twice; a search; the download; a restarted container's last log;
   - a shell that runs `id` as `odoo` (1000), gets "Read-only file system" for the release, is a 404 to an owner who didn't open it, leaves nothing in the pod once closed, and ends with its pod;
   - metrics by the engine's own schedule, and sizes that match `pg_database_size` and `du`;
   - the database's password in no answer, log line, run, activity, notification or process list.
3. **Kubernetes not answering:** `cluster-metrics.spec.ts` (new, with a stand-in, so it runs everywhere) has one alert, resolved. Also once by hand with the `cluster` service paused: the first minute changed nothing, the second made it `unreachable` with one alert, the third added none, and the first answer resolved it.
4. **The server specs, unchanged:** `ssh-sessions`, `metrics-collector`, `sizes`, `devtools` and `journal` passed. `shell-sessions.spec.ts` has new tests; its old one is unchanged. `instance-tools.spec.ts` passed on its third run (272 s). The first found that I had added `pods` to a server's answer too, now only the cluster's. The second got a 502 right after Stop, below.
5. **Secrets:** in 2, and `cluster-client.spec.ts` checks that a refusal doesn't hold the API's token.

`cluster-check.spec.ts` passed too (4), as the check shares the client and the facts.

### Choices

- **A search is plain text in the cluster,** not a regular expression as on a server. There, journalctl runs the pattern on the server; here it would run in Zillsh's own process, where one pattern could stop everything.
- **A page reads from the newest line back,** as Kubernetes can't start anywhere else. It keeps about 10 MB of a container's log, so an older page takes well under a second.
- **`pods`** in the log's answer is there in the cluster only; a server's answer is as it was.
- **`metricsAvailable`** beside `supports`: supported, but not there now. It comes from `servers.facts.metrics`, which each minute's reading sets. A new check of the cluster clears it until the next minute, so the API's log may then say it a second time.
- **CPU is stored as a running total,** made from the rate metrics-server gives. The charts, and their queries, are the same as a server's.
- **Two minutes** without an answer, not one, make the cluster `unreachable`. The count is in memory: a restart of Zillsh starts it again.
- **A shell is ended by name** (`pkill` in the pod). Closing the connection alone leaves it running: tried. If Zillsh is killed rather than stopped, its shells stay until their pod goes.
- **`ShellSessions.start`** takes any terminal, so the limits, the owner check and the end are one piece of code for both.

### What T-141 needs

- `InstancePods.run` runs one fixed command in an instance's Odoo pod with its database's settings, and `ClusterConnection.run` in any pod, such as the mail catcher's.
- `mail` and `loginLinks` in `supportsOf` are still a server's only. `DevtoolsService.mailable` refuses the cluster with "Caught messages need a server…".

### What T-142 needs

- **`schema.d.ts`** has to be generated again: `metricsAvailable` on every instance, and `pods` on the log.
- **The log:** an empty `pods` means no pod, so nothing to show; a pod's log went with it after a restart, an update or a Stop. The search's hint should say plain text. A 503 has the reason in its message.
- **`metricsAvailable` false:** say that CPU and memory are unavailable, not zero.
- **`cpuPercent` is always null** in the cluster: it is a share of one server's CPUs, and the chart's Role can't read nodes. The chart's `cpu`, in cores, is there.
- **Sizes** have a gap for each day the instance was stopped.
- **`e2e/cluster.spec.ts`** lists the tabs, so it fails until it has Logs, Shell and Monitoring. The browser suite was not run.

### Found, not changed

- **Right after a Stop on a server,** a request can still get a 502 instead of the 503 page: Nginx reloads, and a worker with the old configuration takes it. Seen once, in `instance-tools.spec.ts`; Nginx's log shows the refused connection to Odoo. Older than this task, and the playbooks' to change.
- **The dashboard doesn't tell a shell its new size** after it opened, on servers either. So in the cluster too the size is the one at the start.
- **`pkill`, `ps` and `ionice`** come with the runtime image's Ubuntu, but [runtime-image.md](../architecture/runtime-image.md) doesn't promise them. Platform could add them to the contract.

### Not checked

- Several pods of one instance on the real cluster (M34): unit tests only. Several nodes, one that dies, and a node in another time zone.
- A log over 10 MB that Kubernetes has rotated, and the download's limit on the real cluster: unit test only.
- A cluster without metrics-server: with a stand-in only.
- A shell's end by its 15 minutes and 2 hours in the cluster: the code is a server's.
