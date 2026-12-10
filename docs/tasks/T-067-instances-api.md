---
id: T-067
title: Instances, repositories and updates in the API and the engine
area: api
status: todo
depends_on: [T-066]
---

# T-067: Instances, repositories and updates in the API and the engine

## Goal

The API and the engine speak the instance-first model:

- instances are records of a team, each with a Production switch
- repositories are attached to them, each with its own deploy key and push webhook
- every pull-and-restart is an update

Projects, branches, stages and builds are gone, with no migration. This is M12's largest task.

## Context

- [Decision 0004](../decisions/0004-instances-first.md).
- The M12 spec: [Words](../superpowers/specs/2026-12-10-instances-first-design.md#words), [Model](../superpowers/specs/2026-12-10-instances-first-design.md#model), [Behaviour](../superpowers/specs/2026-12-10-instances-first-design.md#behaviour) and [API](../superpowers/specs/2026-12-10-instances-first-design.md#api-t-067-t-068). Build to them exactly. The Roles table there replaces today's.
- T-066's Notes and the new `instance_deploy` and `instance_configure` contract.
- `apps/api/src/modules/projects/` (entities, services, webhook, git rules, instance usage), `backups/`, `overview/`, `devtools/`, `monitoring/` and `activity/`.
- `apps/api/src/engine/jobs.ts` and `processors/`: the deploy, remove, configure, backup and restore processors, the per-server lock, and activity at transitions.
- `docs/architecture/domain-model.md`, `docs/api/events.md` and `docs/api/README.md`.
- The API's e2e and deploy specs: `apps/api/test/`, and `apps/api/src/engine/processors/*.spec.ts`.

The owner allows this task to edit the engine area (`apps/api/src/engine/`): job names and payloads, and the processors.

**Branch:** start from T-066's branch, `ansible/T-066-instance-playbooks-repositories`, not from `main`. The coordinator merges T-066 to T-069 together.

## Deliverables

1. **The migration:**
   - drops `projects`, `branches`, `builds`, today's `instances`, and their rows in `backups` and `activity`, with the project and branch columns
   - keeps users, teams, memberships, servers, runs, backup storage, notifications, alerts and metrics
   - creates `instances`, `repositories` and `updates` as the spec's Model describes
   - says in its comment that this is decision 0004's fresh start. Backup files already in storage stay there, unlisted.
2. **Instances:** the spec's endpoints for listing, creating, reading, patching and removing instances, with its rules.
   - Names, domains, ports and the base domain requirement.
   - The admin password is generated per creation, returned once in the 201, and passed only through `vars.json`.
   - The list returns what the card needs. Memory and CPU % come from the metrics already collected. CPU % is the CPU-seconds delta over the last 5 minutes divided by elapsed time and the server's CPU count. If the collector doesn't record the CPU count yet, add it in the engine.
3. **Repositories:** attach, patch, reorder and detach, as the spec says.
   - A deploy key is generated per repository.
   - The webhook URL is `ZILL_PUBLIC_URL` + `/api/webhooks/repositories/<id>`, with a secret.
   - Enterprise rules: one per instance, branch equals the version, no position.
   - Developers get 403 on changes.
4. **Updates:**
   - Update now and copy, with the spec's triggers, targets, upgrade choices and queueing.
   - **The job** `instance.update` (`{updateId, runId}`) replaces `instance.deploy`. It holds the per-server lock, passes T-066's variables (repositories with their keys, database mode, upgrade, mail catcher from Production, an empty `zill_odoo_conf` and `zill_requirements` until T-068), and stores the result:
     - commits per repository
     - duplicates
     - skipped upgrades
     - requirements per repository, with NUL stripped
     - `odoo_conf_managed`
   - **Instance status follows the runs:**
     - a successful `create` makes the instance `running`
     - a failed one leaves it `failed`, and the next Update now uses `create` again
     - after a failed `keep`, the instance stays as it was. A running instance shows the failed update, and its status stays `running`.
5. **The webhook:** `POST /webhooks/repositories/:repositoryId`, as the spec says.
   - It verifies GitHub's HMAC with a constant-time comparison, before reading anything else.
   - `ping` gets 200. A push to the tracked branch queues an update when Update on push is on.
   - The old project webhook route is removed.
6. **Production:**
   - switching it is for owners only, and queues an update
   - scheduled backups pick production instances
   - copying into production is refused
   - removing production needs an owner
   - the shell and Mail endpoints follow the spec's Roles table
7. **Backups and restore:**
   - re-keyed to `<prefix>/<team>/<instance id>/<UTC time>`, without a project
   - a backup keeps the instance's id, name and host name after removal
   - restore works as today, owners only
8. **Activity and live changes:** the spec's kinds replace `build.*` and `stage.changed`, and toasts follow. `docs/api/events.md` is updated: it's the contract the web reads.
9. **Overview:** `GET /teams/:teamId/overview` keeps working on the new model. Production instances replace production branches by project. T-071 builds the full dashboard data.
10. **Re-rooted endpoints:** logs, mail, shell, metrics and backups of an instance under `/teams/:teamId/instances/:instanceId/…`. The project-scoped paths go.
11. **Docs:**
    - `docs/architecture/domain-model.md` rewritten to the spec's words, model, roles and rules
    - `docs/api/README.md`
    - `openapi.json` regenerated
    - `docs/architecture/overview.md` where it describes projects or builds

## Acceptance criteria

1. **Unit tests** cover:
   - name and domain rules
   - the order and Enterprise rules
   - target and convergence logic: push moves one repository, Update now moves all
   - upgrade choices
   - HMAC verification
   - the role table
   - the CPU % calculation
2. **API e2e, replacing the projects and stages specs:**
   - creating answers 201 with an admin password once, and a `GET` never shows it
   - developers get 403 on every change
   - admins can't switch Production or remove a production instance, and owners can
   - another team's instance and repository get 404
   - the Enterprise rules
   - reordering with a missing or foreign id gets 400
   - the webhook: a bad signature gets 401 and creates nothing, `ping` gets 200, another branch is ignored, Update on push off is ignored, and a matching push queues one update moving only that repository
   - copying into production is refused
3. **Deploy specs against the test server,** rewritten from `instance-jobs`, `stage-builds` and `backup-jobs`:
   - create a 17.0 instance with one repository attached and deployed: `/web/login` answers through Nginx with the Host header, and `admin` logs in with the returned password
   - a signed push webhook updates it, and the deployed commit changes
   - Update now with a module list
   - copy it into a second, non-production instance: the copy is neutralized and its mail is caught
   - back up the production one and restore it
   - remove both, and nothing of theirs is left on the server
   - the `!unsafe` test still passes
4. **Lint, `tsc`, the build and the full API suite pass,** every deploy spec included. Times go in the Notes.
5. **No trace of the old model** is left in `apps/api/src`, outside the migrations: no `Project`, `Branch` (the record), `Stage` or `Build` entity, DTO, route, job or activity kind. Run `grep -rni 'project\|stage\|build' apps/api/src`, and list in the Notes each remaining match and why it stays. A git branch name, for example, stays.

## Out of scope

- Settings files (T-068): pass empty `zill_odoo_conf` and `zill_requirements` until then, and remove today's settings endpoints.
- The dashboard's new data (T-071).
- Web pages (T-069). Don't edit `apps/web/`.
- GitLab webhooks.

## Notes
