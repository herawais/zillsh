# Tasks

The backlog. One file per task. Only the current milestone gets new task files; see [roadmap.md](../roadmap.md). Finished milestones keep theirs as a record.

## After M15

| Task | Area | Depends on |
|---|---|---|
| [T-079 The installer also prints the setup link for this machine](T-079-installer-localhost-link.md) | platform | T-078 |
| [T-080 The bootstrap starts and checks Postgres's own cluster unit](T-080-bootstrap-postgres-check.md) | ansible | T-078 |

## M16: fixes and quick wins ([decision 0008](../decisions/0008-owner-batch-2026-12-11.md))

| Task | Area | Depends on |
|---|---|---|
| [T-081 Server edit and a repository's branches in the API](T-081-api-server-edit-branches.md) | api | T-080 |
| [T-082 Fresh add forms, server edit, a branch list and Retry in the dashboard](T-082-web-fixes-edit-branches-retry.md) | web | T-081 |

## M15: a compact dashboard

From the roadmap's "Next: M15". Decision: [0007](../decisions/0007-compact-dashboard.md). Design: [the M15 spec](../superpowers/specs/2026-12-11-compact-dashboard-design.md), the only design reference. M15 is done: T-076, T-077 and T-078 are on `main` (2026-12-11).

| Task | Area | Depends on |
|---|---|---|
| [T-076 A compact dashboard with a left sidebar](T-076-web-compact-design.md) | web | T-075 |
| [T-077 ⌘K and keyboard shortcuts](T-077-web-command-menu.md) | web | T-076 |
| [T-078 A top bar with search, the bell and the profile menu](T-078-web-top-bar.md) | web | T-077 |

How M15 runs (lean mode): T-076, then T-077, each merged on its own. Each builds everything first and runs its slow checks once at the end. T-076 runs the milestone's full browser suite and takes screenshots for the coordinator's review. T-077 runs its own spec. T-078, added by the owner after using T-076, runs the shell's specs and retakes the screenshots.

## M14: Slack and webhook alerts

From the roadmap's "Next: M14". Decision: [0006](../decisions/0006-alert-destinations.md). Design: [the M14 spec](../superpowers/specs/2026-12-11-alert-destinations-design.md). M14 is done: T-074, T-064 and T-075 are on `main`, and T-075's browser suite passed all 50 tests on 2026-12-11.

| Task | Area | Depends on |
|---|---|---|
| [T-074 Alert destinations, delivery and the new events in the API](T-074-alert-destinations-api.md) | api | T-073 |
| [T-075 The Notifications settings page lists destinations](T-075-alert-destinations-web.md) | web | T-074 |

**Also in this run:** [T-064 Managed servers on Ubuntu 26.04, and a bootstrap that explains sudo](T-064-ubuntu-2604-servers.md) (ansible, depends on T-073). The owner revived it on 2026-12-11, after "This server" on a 26.04 native install stopped at the release check.

How M14 runs (lean mode): T-074, then T-064, then T-075, each merged on its own. Each builds everything first and runs its slow checks once at the end. T-074 runs the three deploy specs of the jobs it edits (bootstrap, instance jobs, backups). T-075 runs the milestone's full browser suite.

## M13: install without Docker

From the roadmap's "Next: M13". Decision: [0005](../decisions/0005-install-without-docker.md). M13 is done: T-072 and T-073 are on `main`, and every installer case, Docker and native, passed on 2026-12-11.

| Task | Area | Depends on |
|---|---|---|
| [T-072 The API runs outside Docker](T-072-api-outside-docker.md) | api | T-071 |
| [T-073 The installer's native path](T-073-installer-native.md) | platform | T-072 |

How M13 runs (lean mode): T-072, then T-073, each merged on its own. Each builds everything first and runs its slow checks once at the end. T-073's installer test is the milestone's full run.

## M12: instances first

From the roadmap's "Next: M12". Decision: [0004](../decisions/0004-instances-first.md). Design: [the M12 spec](../superpowers/specs/2026-12-10-instances-first-design.md), the only design reference, since there are no mockups. M12 is done: all seven tasks are on `main`, and T-071's full API suite (288 of 288) and full browser suite (50 of 50) passed on 2026-12-10.

| Task | Area | Depends on |
|---|---|---|
| [T-065 Every page at full width, forms as two-column sections](T-065-web-full-width.md) | web | T-062 |
| [T-066 Instance playbooks for attached repositories, a created database and configuration files](T-066-instance-playbooks-repositories.md) | ansible | T-062 |
| [T-067 Instances, repositories and updates in the API and the engine](T-067-instances-api.md) | api | T-066 |
| [T-068 odoo.conf and requirements.txt as versioned files in the API](T-068-settings-files-api.md) | api | T-067 |
| [T-069 Instances, repositories and updates in the dashboard](T-069-web-instances.md) | web | T-065, T-067 |
| [T-070 The instance's Settings tab with odoo.conf and requirements.txt editors](T-070-web-settings-files.md) | web | T-068, T-069 |
| [T-071 The team's Overview as a dashboard](T-071-dashboard.md) | web | T-069, T-070 |

How M12 runs (lean mode: one agent at a time, in this order):

1. **T-065** goes first and merges on its own: the full-width rule is visible at once.
2. **T-066 to T-069 are stacked branches,** each started from the previous one's branch, T-069 with T-065 merged in. The coordinator reviews each as it finishes, but merges all four together after T-069 passes. Merged one at a time, `main` would deploy with a contract the API doesn't speak, or show pages whose API is gone.
3. **Before merging that stack,** the owner's own stack still has old projects and instances on its test server. The coordinator removes those instances through today's API first, with the owner's yes, so the fresh-start migration leaves nothing orphaned.
4. **T-070, then T-071,** merge one at a time. T-071 runs the milestone's full suites.

Deploy specs run in T-066 (directly against the test server), T-067 and T-068, which change the engine or playbooks, and at T-071.

## M11: Ubuntu 26.04 (cut to the installer)

T-063 is merged. The owner dropped T-064 on 2026-12-10 to start M12, and revived it on 2026-12-11 (listed under M14); its findings are in the roadmap's "Ubuntu 26.04 LTS".

| Task | Area | Depends on |
|---|---|---|
| [T-063 Ubuntu 26.04 for the installer and the test images](T-063-ubuntu-2604-installer.md) | platform | T-062 |
| [T-064 Managed servers on Ubuntu 26.04](T-064-ubuntu-2604-servers.md) (dropped) | ansible | T-063 |

## M10: instance settings (done)

Done: T-062's full browser suite passed 45 of 45 in 30 minutes. Lean mode: one agent worked through T-060, T-061, then T-062.

| Task | Area | Depends on |
|---|---|---|
| [T-060 Instance settings on the server: Odoo options and extra Python packages](T-060-instance-configure-playbook.md) | ansible | T-056 |
| [T-061 Instance settings in the API, and the job that applies them](T-061-instance-settings-api.md) | api | T-060 |
| [T-062 Odoo configuration and Python packages in the instance's Settings tab](T-062-web-instance-settings.md) | web | T-061 |

## M9: releases and updates (on hold)

On hold since 2026-12-09: the owner rejected this design (see the roadmap's "On hold: M9"). These task files get rewritten before any work starts.

Decision: [0003](../decisions/0003-versions-and-updates.md). Lean mode: one agent works through the tasks in order, after T-056. M9 is done when `v0.9.0` is tagged, published by CI, and installed on the owner's server from the released images.

| Task | Area | Depends on |
|---|---|---|
| [T-057 Release CI, images on GHCR and the changelog](T-057-release-ci.md) | platform | T-056 |
| [T-058 The running version and the update notice](T-058-version-and-update-notice.md) | api | T-057 |
| [T-059 Installs on released images, and `zillsh update`](T-059-zillsh-update.md) | platform | T-057, T-058 |

## M8: install in one command, and the team overview (done)

Done. Decision: [0002](../decisions/0002-installer-and-setup-token.md). Lean mode: one agent works through the tasks in order: T-049, T-050, T-052, T-051, T-054, then T-053. Merge T-049 and T-050 back to back, because the browser suite's first account needs the token page. M8 is done when T-053's full browser suite passes.

| Task | Area | Depends on |
|---|---|---|
| [T-049 Setup token for the first account](T-049-setup-token-api.md) | api | none |
| [T-050 The setup page takes the token](T-050-web-setup-token.md) | web | T-049 |
| [T-051 One-line installer](T-051-installer.md) | platform | T-049, T-050 |
| [T-052 Team overview data](T-052-overview-api.md) | api | none |
| [T-054 The name Zillsh everywhere people read it](T-054-name-zillsh.md) | web | T-051 |
| [T-053 The team overview page](T-053-web-overview.md) | web | T-050, T-052, T-054 |
| [T-055 Installer finds the public address and changes settings later; Zillsh's favicon](T-055-installer-address-domain-favicon.md) | platform | T-051, T-054 |
| [T-056 Add the server Zillsh runs on ("This server")](T-056-this-server.md) | api | T-055 |

## M7: Heroku-style dashboard, live

Design: [docs/superpowers/specs/2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md). Plan: [docs/superpowers/plans/2026-12-08-heroku-style-dashboard.md](../superpowers/plans/2026-12-08-heroku-style-dashboard.md), which each task points to.

| Task | Area | Depends on |
|---|---|---|
| [T-040 Activity log and live event stream](T-040-activity-stream.md) | api | none |
| [T-041 Activity at engine transitions](T-041-engine-activity.md) | engine | T-040 |
| [T-042 Data for the new pages](T-042-page-data.md) | api | none |
| [T-043 Layout kit, header and the simple pages](T-043-web-kit.md) | web | none |
| [T-044 Live layer, toasts, activity feed and pager](T-044-web-live.md) | web | T-040, T-043, T-048 |
| [T-045 Project record: pipeline, builds, backups, activity, settings](T-045-web-project.md) | web | T-042, T-043, T-044 |
| [T-046 Instance record: overview and tabs](T-046-web-instance.md) | web | T-042, T-043, T-044 |
| [T-047 Team activity and layout enforcement](T-047-web-enforcement.md) | web | T-045, T-046 |
| [T-048 Pagination and server-side search on list endpoints](T-048-pagination-api.md) | api | none |

T-040, T-042 and T-043 start at once. Web e2e suites run one at a time on the shared machine. M7 is done when T-047's full e2e suite passes.

## M6: monitoring and alerts

| Task | Area | Depends on |
|---|---|---|
| [T-037 Metrics collection](T-037-metrics.md) | engine | T-034 |
| [T-038 Metrics, alerts and notifications in the API](T-038-monitoring-api.md) | api | T-037 |
| [T-039 Monitoring and notifications in the dashboard](T-039-web-monitoring.md) | web | T-036, T-038 |

M6, and v1, are done when T-039's end-to-end test passes.

## M5: developer tools

| Task | Area | Depends on |
|---|---|---|
| [T-033 Mail catcher on every server](T-033-mail-catcher.md) | ansible | T-018 |
| [T-034 SSH commands and shell sessions](T-034-ssh-sessions.md) | engine | none |
| [T-035 Logs, caught mail and the web shell in the API](T-035-devtools-api.md) | api | T-033, T-034 |
| [T-036 Logs, mail and shell in the dashboard](T-036-web-devtools.md) | web | T-023, T-035 |

M5 is done when T-036's end-to-end test passes.

## M4: backups

| Task | Area | Depends on |
|---|---|---|
| [T-028 Backup and restore playbooks](T-028-backup-playbooks.md) | ansible | T-018 |
| [T-029 S3-compatible storage for development](T-029-dev-storage.md) | platform | none |
| [T-030 Backup storage and backups](T-030-backups-api.md) | api | T-029 |
| [T-031 Backup and restore jobs, schedule and retention](T-031-backup-jobs.md) | engine | T-028, T-030 |
| [T-032 Backups in the dashboard](T-032-web-backups.md) | web | T-027, T-030, T-031 |

M4 is done when T-032's end-to-end test restores a production backup.

## M3: stages

| Task | Area | Depends on |
|---|---|---|
| [T-024 Production updates and neutralized staging copies](T-024-stage-databases.md) | ansible | T-018 |
| [T-025 Branch stages](T-025-stages-api.md) | api | T-020 |
| [T-026 Builds by stage](T-026-stage-builds.md) | engine | T-021, T-024, T-025 |
| [T-027 Stages in the dashboard](T-027-web-stages.md) | web | T-023, T-025, T-026 |

M3 is done when T-027's end-to-end test passes: production's data reaches a neutralized staging copy.

## M2: projects and builds

| Task | Area | Depends on |
|---|---|---|
| [T-017 Odoo prerequisites on every server](T-017-odoo-prereqs.md) | ansible | none |
| [T-018 Instance deploy and remove playbooks](T-018-instance-playbooks.md) | ansible | T-017 |
| [T-019 Deploy and remove job contract](T-019-deploy-job-contract.md) | engine | none |
| [T-020 Projects, branches, builds and webhooks](T-020-projects-api.md) | api | T-019, T-022 |
| [T-021 Deploy and remove jobs](T-021-deploy-jobs.md) | engine | T-018, T-020 |
| [T-022 Compose changes for M2](T-022-compose-m2.md) | platform | none |
| [T-023 Projects and builds pages](T-023-web-projects.md) | web | T-015, T-020, T-021 |

T-017, T-019 and T-022 can start at once. M2 is done when T-023's end-to-end test passes: connect a repository, deploy a branch, and reach its Odoo instance.

## M1: accounts and servers

| Task | Area | Depends on |
|---|---|---|
| [T-007 Accounts and sessions](T-007-accounts.md) | api | none |
| [T-008 Teams, roles and invites](T-008-teams.md) | api | T-007 |
| [T-009 Servers, stored secrets and runs](T-009-servers.md) | api | T-008, T-010, T-012 |
| [T-010 SSH tools and the bootstrap job contract](T-010-ssh-tools.md) | engine | none |
| [T-011 Server bootstrap job](T-011-bootstrap-job.md) | engine | T-009 |
| [T-012 Compose changes for M1](T-012-compose-m1.md) | platform | none |
| [T-013 API client, forwarding and end-to-end tests](T-013-web-api-client.md) | web | T-012 |
| [T-014 Setup, login and logout pages](T-014-web-auth.md) | web | T-007, T-013 |
| [T-015 Teams, members and invites pages](T-015-web-teams.md) | web | T-008, T-014 |
| [T-016 Servers pages](T-016-web-servers.md) | web | T-011, T-015 |

T-007, T-010 and T-012 can start at once, and T-013 as soon as T-012 is merged. The ansible area has no M1 task. M1 is done when T-016's end-to-end test passes.

## M0: bootstrap (done)

| Task | Area | Depends on |
|---|---|---|
| [T-001 Dev compose file](T-001-dev-compose.md) | platform | none |
| [T-002 API bootstrap](T-002-api-bootstrap.md) | api | T-001 |
| [T-003 Dashboard bootstrap](T-003-web-bootstrap.md) | web | T-001 |
| [T-004 Ansible bootstrap](T-004-ansible-bootstrap.md) | ansible | T-001 |
| [T-005 Ansible runner](T-005-engine-runner.md) | engine | T-002, T-004 |
| [T-006 Production compose file](T-006-production-compose.md) | platform | T-002, T-003, T-004 |

The status of a task is in its own file, not in this table.

## Protocol

1. **Pick.** Take a task only if its `area` is yours, its `status` is `todo`, and every task in `depends_on` has `status: done` **on `main`**.
2. **Check it is free.** Run `git branch --list '*T-NNN*'`. If a branch exists, another agent has the task. All worktrees share one repository, so you see every agent's branches.
3. **Claim.** Create your worktree and branch from the current `main`. The branch is the claim. The slug is the task's file name after the id: T-005 is `engine/T-005-engine-runner`.

   ```sh
   git worktree add ../zill-worktrees/<area>-T-NNN -b <area>/T-NNN-<slug> main
   ```

4. **Work** inside your area. Read the files under Context first.
5. **Verify.** Run every acceptance criterion and read its output. A criterion you did not run is not met.
6. **Hand off.** Fill in the task's Notes, set `status: done`, commit that as your last commit, and stop. Do not merge.
7. **Merge.** The owner reviews and merges into `main`. Until then the work is not done for anyone else.

If no task of your area can start yet, claim nothing, create no branch, tell the owner which dependency you are waiting for, and stop.

If you get blocked after claiming, write why in Notes, leave the status as `todo`, commit, and stop.

## Rules

- A task's status is `todo` or `done`. Nothing else.
- Edit only your own task file, and in it only `status` and Notes.
- Agents do not create tasks. If you see work that is missing, propose it in your Notes; the owner decides.
- Stay within the task. Anything under Out of scope stays untouched even if it looks easy.

## Shorthand

In task files, **`dc`** means `docker compose -f compose.dev.yml`. Everything runs through it; see the Docker Compose rule in the root [AGENTS.md](../../AGENTS.md).

## Task file format

```markdown
---
id: T-NNN
title: Short title
area: api | engine | web | ansible | platform
status: todo
depends_on: [T-NNN]
---

# T-NNN: Short title

## Goal
One or two sentences: what exists when this is done, and why it matters.

## Context
Files to read before starting.

## Deliverables
What to create or change.

## Acceptance criteria
Numbered checks: a command to run and what it must show.

## Out of scope
What not to do here.

## Notes
Written by the agent at hand-off: what was done, defaults used for open
decisions, anything the next agent should know, proposed follow-up tasks.
```
