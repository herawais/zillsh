---
id: T-142
title: Logs, shell, metrics, mail and login links of the cluster in the dashboard, and M33's full test
area: web
status: done
depends_on: [T-141]
---

# T-142: Logs, shell, metrics, mail and login links of the cluster in the dashboard, and M33's full test

## Goal

The dashboard's part of M33 ([decision 0017](../decisions/0017-instances-in-a-cluster.md), points 22 to 25), then the milestone's one full run.

## Deliverables

1. The tabs and actions appear by `supports`, as before: Logs, Shell, Mail, Metrics with sizes, "Log in as…". Only words differ for the cluster.
2. **Logs** say that they come from the running pods, and that a replaced pod's log is gone.
3. **Metrics that are unavailable** say what is missing, metrics-server, and never show as zero. Sizes show without it.
4. **The cluster's page** shows whether file locks work, and what that means for login links when they don't. An unreachable cluster looks as an unreachable server does.
5. The preview's note in Add server, and the guide, say what is true after M33.

## Acceptance criteria

1. `tsc`, lint and Vitest pass.
2. The browser spec on the `cluster` service grows: read and search the log, type in the shell, read a caught message, log in as a user.
3. Screenshots at desktop and phone width of each new tab, and of metrics unavailable.
4. Once, at the very end: the full browser suite, `chart-test.sh`, and the engine's cluster specs. One heavy thing at a time. Rerun only what failed.

## Out of scope

- M34.

## Notes

Done on 2026-12-24.

### Results

1. `tsc`, lint: clean. The dashboard's Vitest: 587 passed in 88 files.
2. `e2e/cluster.spec.ts` now also reads and searches the log, types in the shell, waits for a CPU and a memory reading, reads the sizes, reads a caught message, logs in as a user, and finds no log once the instance is stopped. Passed each of the four times it ran whole, in 13 to 14 minutes.
3. Screenshots, at 1440 and 390, light and dark: each new tab, one message, "Log in as…", Add server, the cluster with its file locks, metrics unavailable, locks that fail, and an unreachable cluster. In the worktree's `test-results/T-142/`, not committed. Those of metrics unavailable are older than the change of CPU's digits below, so they still read "0.00 cores". Metrics were made unavailable by stopping metrics-server, the cluster unreachable by pausing it, and the failing locks by changing the recorded fact.
4. Once, at the end, with what failed run again:
   - **The browser suite,** 103 tests: 90 passed, 13 are skipped unless asked for (screenshots), none failed, but **in two parts**. After 83 tests a guard on Docker's memory stopped the stack: 833 MB was left beside another project. The remaining 20, `layout` and the screenshots, ran on the same data once there was room. `cluster` ran again after each of the two changes of CPU below. The other projects did not.
   - **`chart-test.sh`:** its first run had one failure in 66 checks, a 502 at the sign-in right after `helm upgrade` (see Found). The second passed, 66 of 66 in 520 s.
   - **The engine's six cluster specs,** 33 tests: `cluster-check` (4), `cluster-tools` (5), `cluster-mail-login` (6), `cluster-instance` (1) and `cluster-domains` (8) passed at once. `cluster-backups` (9) had one failure, on a fault in the spec, fixed below. Its next run failed whole, as the cluster had been set up again with only two of its three volumes deleted, so it had no runtime image. The one after passed, 9 of 9 in 19.6 minutes.

### Choices

- **"Log in as…" stays visible, disabled with the API's reason,** when the cluster's file locks don't work. The other tabs and actions are hidden when `supports` says no. Here the operator can put it right, so the page says how.
- **The log's hint** under its toolbar says where the lines come from, and that the search takes plain text. On servers the same line says that it takes a regular expression.
- **CPU without a share:** in the cluster the instance's card and Overview show RAM alone, as there is no share of one server's CPUs to give. Metrics has the cores.
- **Without metrics-server,** what was read before stays in the charts, as "Last" and not "Now". The card says "Needs metrics-server".
- **CPU has more digits when it is small** (`formatCores`): 0.30, 0.012, 0.0022. On servers' instances too. A server's own values read as before.

### Fixed outside the dashboard

- **An instance's first reading gave a CPU of 0** (`monitoring.controller.ts`, for servers and the cluster). CPU is the growth between two readings, so the first of a range has none; the query made that 0, and each chart began with a false zero. With a test.
- **`cluster-backups.spec.ts`** gives its server a port where nothing listens for some 20 seconds. When the minute's metrics were read just then, the server became unreachable, and the next test could create nothing on it. It now puts the server back to ready.
- **`chart-test.sh`** prints the answer when a sign-in fails.

### Found, not changed

- **A 502 for some seconds after `helm upgrade`,** once in six upgrades repeated for this. The dashboard answers it, "The API cannot be reached", after 10 seconds without a connection to the API, whose pod was just replaced; the next request works. Probably the cluster's network still leads to the old pod: not proven.
- **A server's or the cluster's page that is open** doesn't show that it became unreachable until it is loaded again.
- **README.md** still says that the cluster's logs, shell and metrics come next.

### Not checked

- The browser projects of servers' instances after the two changes of CPU: only unit and API tests.
- "Log in as…" with slow locks, or none on record, in a browser: unit tests only.
- An amd64 cluster, several nodes.
