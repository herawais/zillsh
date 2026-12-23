---
id: T-142
title: Logs, shell, metrics, mail and login links of the cluster in the dashboard, and M33's full test
area: web
status: todo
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
