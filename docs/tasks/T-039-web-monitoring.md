---
id: T-039
title: Monitoring and notifications in the dashboard
area: web
status: todo
depends_on: [T-036, T-038]
---

# T-039: Monitoring and notifications in the dashboard

## Goal

Servers and instances show their charts, and notifications reach the team in the dashboard. Its Playwright test is the end-to-end check of M6, and of v1.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-038's endpoints
- The `dataviz` guidance, if the agent has it: one palette, accessible charts

## Deliverables

- **Charts** on a server's page (load, memory, disk) and an instance's page (memory, CPU), with a 1 hour, 24 hours or 7 days switch. Accessible: values readable in a table toggle or tooltips, not color alone.
- **A notification bell** in the header with the unread count, a list, and mark read.
- **Team settings, Notifications:** the webhook URL, and its secret shown once.

## Acceptance criteria

Playwright tests on a fresh stack prove each of these, and lint, unit tests and the build pass:

1. After a minute of collection, the test server's page shows a memory chart with data.
2. A failed build shows a notification in the bell; marking it read clears the count.
3. Saving a webhook URL shows the secret once.

## Out of scope

Anything after v1.

## Notes
