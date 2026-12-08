---
id: T-039
title: Monitoring and notifications in the dashboard
area: web
status: done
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

**Done.** Every criterion is proven by `e2e/monitoring.spec.ts` on a fresh stack with the test server, in a full suite run with T-023's deploy: 17 tests passed in 11.2 minutes. Lint, the unit tests (29) and the build pass. The branch is stacked on T-023 (`web/T-023-web-projects`), as the owner asked, and is rebased on it after T-021.

1. On the page of `web-1`, which `e2e/servers.spec.ts` bootstrapped and which has collected readings since, the Memory chart is drawn with its latest value ("Now 59%, 4.6 GB of 7.7 GB"). The table view lists the same values.
2. In a team of its own, the test bootstraps a server and creates a project whose deploy key is never authorized on the fixture's git server. Deploying `main` fails at fetching the repository; the bell then reads "Notifications, 1 unread" and lists "Build of main on unauthorized-addons failed". "Mark read" clears the count.
3. Saving a webhook URL shows its secret. After a reload the URL is shown, the secret is not.

**Built:**

- **Charts** (`metrics.tsx`): on a server's page, load, memory and disk (as a share of the total); on an instance's page, memory and CPU. A 1 hour, 24 hours or 7 days switch sits above them, and "Show as a table" lists the same values with their times. Each chart's latest value is written beside its title, and a tooltip with a crosshair gives every point's value and time. The charts ask again every minute, as readings arrive; while a new range loads, the previous charts stay, dimmed.
- **An instance page** at `/teams/[teamId]/projects/[projectId]/instances/[instanceId]`: branch, status, URL and the charts, as stacked sections without tabs, so T-036 can add its tabs or sections. A branch's name on the project page links to it when it has an instance.
- **The notification bell** in the header, for the team in the URL. It shows the unread count (in its accessible name too), a list with severity in words and an icon, time, a link and "Mark read", plus "Mark all as read". It asks every 30 seconds and when opened.
- **Team settings, Notifications** (owners): the webhook URL that is set, from the team's `webhookUrl`; saving shows the new secret once, with how requests are signed; "Remove webhook" when one is set.

**Choices made here:**

- **Chart design** follows the dataviz guidance:
  - Each metric is its own chart with a single series and one axis, so no legend: its title names it. The line is 2 px, with a 10 % wash.
  - The color is one blue, `--chart-1`: `#257de0` light and `#338ced` dark, the guidance's first slot. Its palette validator, run in the dev container, passes every check against both card surfaces (`#ffffff`, `#171717`).
  - With fewer than three readings the chart draws 8 px dots ringed in the surface color, since one reading draws no line. The test found this: a freshly ready server showed an empty chart.
- **Status colors** (good, warning, critical) are tokens in `globals.css`, from the same palette, used only beside an icon and a word. Recharts came with shadcn/ui's `chart`, along with its `popover` and `toggle-group`.
- **Instance page route:** the API has no endpoint for one instance, so the page finds it among its project's branches; hence the project in the route.
- **Specs:** `e2e/monitoring.spec.ts` runs in a new `monitor` Playwright project after `deploy`, because it bootstraps the test server too and must not run at the same time as another bootstrap or deploy. Criterion 1 reads the readings of `web-1`. The bell and webhook tests each create their own team, so they meet no other spec's notifications. `addServer` in `e2e/helpers.ts` now takes the team to add the server to.
- **Before T-021,** a failed bootstrap stood in for the failed build. It went once builds could fail.
- **Stalls:** two earlier runs stalled with a BullMQ job that lost its lock. The owner traced this to the Mac's maintenance sleep freezing the Docker VM, and to other agents' deploys filling the CPU; runs pass with sleep blocked.

**Outside the web area:** nothing. `pnpm-lock.yaml` gains Recharts 3.8.0 and its d3 dependencies, additions only, for the `apps/web` importer.

