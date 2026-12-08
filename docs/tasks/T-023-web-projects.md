---
id: T-023
title: Projects and builds pages
area: web
status: done
depends_on: [T-015, T-020, T-021]
---

# T-023: Projects and builds pages

## Goal

From the dashboard, a team connects a repository, sees every branch with its instance and URL, deploys a branch, and watches a build's log while it runs. Its Playwright test is the end-to-end check of M2.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-020's endpoints and `docs/api/logs.md` (written by T-020)

## Deliverables

- **Team settings:** base domain and certificates (`none` or Let's Encrypt with an email), for owners.
- **Projects** at `/teams/[teamId]/projects`: list, and "New project" (name, git URL, Odoo version, server). After creating, show the public deploy key and the webhook URL and secret with copy buttons, and short instructions for GitHub, GitLab and Gitea. The secret is shown only then.
- **A project's page:** its branches, each with its instance's status and URL (a link), the latest build, and "Deploy" (owners and admins). A form to deploy a branch by name.
- **A build's page:** commit, trigger, status, and the log, following new lines while the run is queued or running (polling with `logOffset` every second).
- The sidebar's Projects entry becomes a link.

## Acceptance criteria

Playwright tests on a fresh stack prove each of these, and lint, unit tests and the build pass:

1. An owner sets the base domain `zill.test`, adds and bootstraps the test server (reusing T-016's helpers), then creates a project for T-018's fixture repository at Odoo 17.0; the test authorizes the shown deploy key on the fixture's git server.
2. Deploying `main` from the project page shows the build's log growing, then the instance as running with the URL `main-<slug>.zill.test`.
3. That instance answers with Odoo's login page (checked from the `e2e` service through the test server with the host name).
4. A developer sees the project and its instances but no deploy controls.

## Out of scope

Stages (M3), backups (M4), the web shell and mail (M5).

## Notes

**Done.** Every criterion is proven by `e2e/projects.spec.ts` on a fresh stack with the test server. The whole suite passed: 14 tests in 10.2 minutes, the deploy test taking 7.1 of them. Lint, the unit tests (24) and the build pass. The branch is rebased on main after T-021 and T-024.

1. The owner sets the base domain `zill.test`, adds and bootstraps the test server with T-016's helpers, and creates the project for the fixture at Odoo 17.0. The test then publishes the fixture and authorizes the shown deploy key on its git server with `infra/ansible/tests/sample-addons.sh`.
2. "Deploy branch" with `main` opens the build's page. The test sees the log appear, waits for "Succeeded", and checks the log is longer than it first saw (cloning Odoo prints nothing for minutes, so sampling within a minute was flaky). Back on the project page, `main` is "Running" with a link to `main-sample-addons.zill.test`.
3. `curl -H 'Host: main-sample-addons.zill.test' http://testserver/web/login` from the `e2e` service returns Odoo's login form.
4. A developer sees the project and the instance's link, but no "New project", "Deploy" or deploy form.

**Built:**

- **Team settings:** a "Domain and certificates" card for owners (base domain; certificates `none` or Let's Encrypt, which asks for an email). Other members see the base domain read-only.
- **Projects** (`/teams/[teamId]/projects`): list and "New project" (name, git URL, Odoo version, server). After creating: the deploy key, webhook URL and secret with copy buttons, short instructions for GitHub, GitLab and Gitea, a warning that the secret is shown only once, and a reminder when the team has no base domain yet. GitHub users are told to choose `application/json`.
- **A project's page:** branches with the instance's status and URL (a link) and the latest build; "Deploy" per branch and a form to deploy a branch by name, for owners and admins; the 10 latest builds; the deploy key and webhook URL. While an instance is deploying or removing, or a build is queued or running, the page renders itself anew every 2 seconds.
- **A build's page:** branch, commit, trigger, status, and the log, polled once a second with `logOffset` while queued or running (`docs/api/logs.md`).
- **The sidebar's Projects entry** links to the projects.

**Choices made here:**

- Statuses of servers, instances and runs share one `status.tsx` (words, icon and color). The log panel is now one component (`log-panel.tsx`) for runs and builds.
- `e2e/projects.spec.ts` runs in a new `deploy` Playwright project after `chromium`, because it bootstraps the test server, as `e2e/servers.spec.ts` does, and two bootstraps at once would fight over its package manager. The second bootstrap of an already bootstrapped server takes seconds. T-016's helpers moved to `e2e/helpers.ts`, with `newDeveloper`.

**Outside the web area:** nothing.
