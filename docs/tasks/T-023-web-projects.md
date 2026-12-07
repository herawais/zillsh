---
id: T-023
title: Projects and builds pages
area: web
status: todo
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
