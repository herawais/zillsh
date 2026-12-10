---
id: T-067
title: Instances, repositories and updates in the API and the engine
area: api
status: done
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

### What was built

- **Migration** `1796900656052-InstancesFirst`, hand-written, decision 0004's fresh start. It drops `projects`, `branches`, `builds` and the old `instances`, every backup row, and activity rows of the old model (those with a project or an instance, `build.*`, `stage.changed`), with `activities.project_id` and `branch` and `backups.project_id`. It creates `instances`, `repositories` (a deferred unique position, a partial unique index for one Enterprise each) and `updates`, and adds `backups.source_name` and `metrics.cpu_count`. `down()` throws. `migration:generate` reports no drift, and it ran correctly on a database holding old-model rows.
- **`src/modules/instances/`** replaces `projects/`. It has pure rules (`rules.ts`, `git.ts`, `convergence.ts`, `upgrade.ts`, `webhook.ts`, `permissions.ts` with the spec's Roles table, `usage.ts` for memory and CPU %), the instances, repositories and updates services, the team-scoped controller, and the public webhook controller.
- **Engine:** `instance.update` (`{updateId, runId}`) replaces `instance.deploy`, and `instance.configure` is gone until T-068. The plan is fixed when the run starts. vars.json passes `zill_repositories`, `zill_database`, `zill_upgrade`, `zill_mail_catcher` (not production), `zill_odoo_conf: ''` and `zill_requirements: ''`, and, for a create only, language, country, demo and `zill_admin_password`. A success stores per-repository commits and requirements (NUL stripped), pins targets, and records duplicates, skipped upgrades, `managedConf` and the current update. `instance.remove` deletes the instance with its repositories and updates. Metrics read the server's CPU count (`nproc`).
- **Backups:** keyed `<prefix>/<team>/<instance id>/<UTC time>`, keeping the instance's id, name and host name. `GET`/`POST /instances/:id/backups`. The schedule picks running production instances. Restore is for owners only, needs a database, answers 409 while an update is queued or running, and a production instance takes only its own backups.
- **Activity, live changes, toasts, overview, devtools and alerts** follow instances. The overview also lists `instance.failed` and `backup.overdue`, and counts production instances backed up in the last 26 hours.
- **Docs:** `domain-model.md` rewritten; `docs/api/README.md`, `events.md` and `docs/architecture/overview.md` updated; `openapi.json` regenerated. The api and engine `AGENTS.md` briefs got three wording fixes, and prettier ran on the files this task touched.

### Acceptance criteria

`dc` is `docker compose -f compose.dev.yml -p t-067`. Everything ran inside the dev container, on a fresh stack (`dc down`, then `dc up -d --wait postgres redis testserver s3`, Ubuntu 24.04 test server).

1. **Unit tests: pass.** `rules.spec` (names, domains, order and Enterprise rules), `convergence.spec` (a push moves one repository, Update now moves all, targets), `upgrade.spec`, `webhook.spec` (HMAC), `permissions.spec` (the role table), `usage.spec` (CPU %), `git.spec`, `secret-box.spec` (admin password), `parse.spec` (CPU count). All ran in the full run below.
2. **API e2e: pass.** `test/instances.e2e-spec.ts` replaces the projects and stages specs and covers every point listed. Activity, overview, pagination, backups and both devtools specs moved to instances.
   - Full run, once: `caffeinate -i dc run --rm dev sh -c 'cd apps/api && pnpm exec vitest run --exclude src/engine/processors/instance-jobs.spec.ts --exclude src/engine/processors/backup-jobs.spec.ts --exclude src/engine/processors/server-bootstrap.spec.ts'`. Result: 36 files and 207 tests passed; 2 files and 8 tests failed; 203 s.
   - Both failures were test bugs. The instances list test sent `?page=`, which lists don't take. The overview helper reused one SQL parameter in two types. I fixed both (11ad34d).
   - Rerun of only those two files: 31 of 31 passed, 6 s.
3. **Deploy specs: deferred to the end of M12 by the owner.**
   - Rewritten, and they compile, lint and build: `src/engine/processors/instance-jobs.spec.ts` and `backup-jobs.spec.ts`.
     - instance-jobs creates a production 17.0 instance with one repository; admin logs in through Nginx with the returned password; a signed push updates it to the new commit, keeping its data; Update now upgrades `['base', 'zill_sample']`, with `zill_sample` reported as skipped; it is copied into a second instance, neutralized, with mail caught in Mailpit; a first creation fails and leaves the Linux user and home; all three are removed and the server is checked for any trace.
     - backup-jobs backs up and restores a production instance and checks the key format.
   - `stage-builds.spec.ts` is deleted: its kept-data and copy checks moved into instance-jobs.
   - Not run: those two, and `server-bootstrap.spec.ts` (a real bootstrap; only one column name changed in it).
   - The `!unsafe` test in `src/engine/ansible/ansible-runner.spec.ts` did run in the full run, because it needs the test server but deploys no Odoo: 7 of 7 passed, 160 s.
4. **Lint, tsc, the build and prettier: pass,** 10 s: `dc run --rm dev sh -c 'cd apps/api && pnpm exec tsc --noEmit -p tsconfig.json && pnpm exec oxlint --type-aware --deny-warnings src/ test/ && pnpm exec prettier --check "src/**/*.ts" "test/**/*.ts" && pnpm build'`. The full suite passes as in 2, except the deploy specs, which are deferred as in 3.
5. **No trace of the old model.** `grep -rni 'project\|stage\|build' apps/api/src`, outside `src/migrations/`, leaves only these, each staying:
   - `src/config/database.ts`: imports and registers the `Projects` and `Stages` migrations, which every database's migration history needs. One comment uses "the TypeScript build".
   - `src/openapi.ts`: `DocumentBuilder`, `.build()` and "build the module graph": Swagger and Nest APIs.
   - `createQueryBuilder`: TypeORM, in `auth/setup-token.ts`, `teams/teams.service.ts`, `instances/instances.service.ts` and `instances/updates.service.ts`.
   - `instances/usage.ts`: Postgres's `json_build_object`.
   - `engine/processors/instance-jobs.spec.ts`: Odoo's `build_email`.
   - The verb "build", about commands or pip packages: `engine/ssh/ssh-exec.ts` (one comment) and `engine/AGENTS.md` (two lines).

   The migrations themselves keep the old names.

### My small decisions

- Creating an instance needs a `ready` server (409 otherwise).
- **The admin password** is never stored, logged or put in a job payload.
  - It is an HMAC of the update id, with a key derived from `ZILL_SECRET_KEY` by HKDF (`SecretBox.adminPassword`).
  - The API computes it for the 201 and the engine recomputes it for vars.json.
  - Anyone holding the secret key and the database can derive it, as they can decrypt every SSH key.
- **A failed creation's retry:** Update now with no database queues `create` with a new password and trigger `manual`. `POST …/updates` answers 202 `{update, adminPassword}` only then. While a creation is queued or running, Update now and copy answer 409.
- **Deploy it** is an Update now, as the spec's API says: there is no deploy endpoint. Its trigger is `repository` when a never-deployed repository is attached. `updates.to_heads` marks updates that bring every repository to its head (create, Update now, copy), so a run that finishes later can't re-pin those targets.
- **A change while the creation is only queued** (domain, Production, repositories, a push) is stored, not queued: the creation reads it when it starts. It queues an update once a database exists, or while the creation runs.
- **A push joins a queued push update** (the spec's "replaces a queued one"): the plan is fixed when the run starts, so the newest target wins.
- **The webhook:**
  - It answers 200 `{updateId}`, null when it ignores the push.
  - An unknown repository id gets 401, like a bad signature.
  - The old `/webhooks/git/:projectId` route is gone (404).
- The repository name of `git@testserver:/srv/git/sample_addons.git` is `srv/git/sample_addons`: the whole path, without `.git`.
- Update on push defaults to off on a production instance. Admins may change a production instance's domain; only owners switch Production.
- A failed removal leaves the instance `failed`; removing it again finishes the job. A removal interrupted by an API restart stays `removing`: the run isn't linked to its instance, so stale-runs can't tell.
- A `keep` update that finds no database fails and is not retried with `create`, because the instance has had a database. See question 3.
- The team-level `GET /backups` stays beside the instance-level list. Its `q` now matches the instance's name as well as its host name.
- Lists keep `limit` and `offset`, which is "as today" in the spec's API, rather than `?page=`.
- Settings endpoints and the `instance.configure` job are removed until T-068. The `settings.*` activity kinds stay in the list.
- GitLab webhooks are out of scope: only GitHub's format is read.

### What T-068 needs

- `instance-jobs.ts` passes `zill_odoo_conf: ''` and `zill_requirements: ''`. Replace them with the applied files' texts. `managedConf` already stores `result.odoo_conf_managed`.
- Each repository's `requirements` (its `requirements.txt` at the last update, NUL stripped) is stored on `repositories.requirements`.
- `jobs.ts` has no configure job any more: T-068 adds its own.
- `permissions.ts` holds the Roles table: add the settings rows.
- The `settings.*` activity kinds and their toasts are still listed.

### What T-069 needs

- The endpoints and shapes are in `docs/api/README.md` ("Instances") and `openapi.json`. The web's `schema.d.ts` is not regenerated here, as asked.
  - `POST /instances` answers `{instance, update, adminPassword}`: show the password once.
  - `POST …/updates` answers `{update, adminPassword?}`. The password is present only when it re-creates the database after a failed creation: show it then too.
  - Deploy it is `POST …/updates`.
  - Repositories carry `deployKey`, `webhookUrl` and `webhookSecret`, which is null for developers.
  - One update's log: `GET …/updates/:id?logOffset=`, with `logLength` and `currentStep`.
- Live changes: `instance`, `update` (with `instanceId`, step changes at most every 3 s), `repository` (with `instanceId`), `server`, `backup`, `notification`, `member`.
- Activity kinds and toasts are in `events.md`.
- `GET …/mail` is 404 on a production instance. The shell follows the Roles table.
- The API doesn't ask for the typed name when removing a production instance: the dialog does (question 2).

### Questions for the coordinator

1. Is the derived admin password (HMAC of the update id with a key from `ZILL_SECRET_KEY`) acceptable, or should it be random and held encrypted until the run?
2. Should `DELETE` of a production instance require the typed name (for example `?confirm=<name>`) in the API too, as restore requires the host name?
3. The playbook contract says the API retries a `keep` update on a missing database with `create`. I don't: an instance that once had a database stays on `keep`. Should a missing database re-create it, with a new password?

### After review

The coordinator answered the questions and asked for four changes. Each is on this branch. Where they conflict with what is written above, they replace it.

1. **The admin password is random** (1b67426).
   - `newAdminPassword()` in `rules.ts` gives 24 URL-safe characters (144 random bits).
   - It is stored encrypted with `SecretBox` in `updates.admin_password` (migration `UpdateAdminPassword1796900656053`). The column is `select: false`, so it is read only when asked for.
   - It is returned once, in the creation's 201, or in the 202 of an Update now that re-creates the database.
   - The column is cleared as soon as the run ends, whatever the outcome:
     - by `instance.update` in a `finally`, including its early exits (instance removing, records missing);
     - when queueing the job fails;
     - by the startup sweep, for every update whose run is `success` or `failed`.
   - The engine decrypts it only into vars.json. A creation whose password is gone (for example after a restart) fails with a log line, and Update now creates the database with a new one.
   - `SecretBox.adminPassword` and its HKDF key are removed.
2. **Removing a production instance takes its typed name** (79c0e94, 966d469).
   - `DELETE /instances/:id` takes the body `{confirmName}`. On a production instance, a missing or different name answers 400 with "confirmName must be the instance's name…". Other instances need nothing.
   - The check runs after the role check, as restore checks the host name.
   - The deploy specs send it for 'sample-addons' and 'shop'.
   - 966d469 types the body as the DTO: as `RemoveInstanceDto | undefined` it skipped validation, so unknown fields got through.
   - openapi.json and `docs/api/README.md` describe it. T-069's dialog sends the name it already asks for.
3. **A missing database stays a failure** (5ff4619).
   - Behaviour unchanged.
   - Only the one sentence in `playbook-contract.md` changed: the api passes `create` only for an instance that never had a successful `create`, and `keep` on a missing database fails the update.
4. **A removal cut off by a restart no longer leaves the instance stuck** (730cfb5).
   - `instances.removal_run_id` (migration `InstanceRemovalRun1796900656054`) links an instance to its latest `instance_remove` run.
   - The startup sweep sets an instance that is still `removing` under an interrupted run back to `failed`, so it can be removed again.
   - A queued removal is left alone: its job survives in Redis.
   - `src/engine/processors/stale-runs.spec.ts` checks this and the admin password clearing against the test database. With the removal recovery disabled, it fails ("expected 'removing' to be 'failed'").
5. **Paging and a push joining a queued push:** kept as they were.

**Checks, run once at the end:**

| Check | Result |
|---|---|
| tsc, oxlint (`--type-aware --deny-warnings`), prettier, `nest build` | Pass |
| Unit specs: `rules.spec` 11, `secret-box.spec` 4, `stale-runs.spec` 2 | Pass |
| `migration:generate` | No drift |
| `test/instances.e2e-spec.ts` (21) and `test/activity.e2e-spec.ts` (10) | 31/31 pass. The first run caught the unvalidated body, fixed in 966d469. |

The deploy specs (`instance-jobs.spec`, `backup-jobs.spec`) were edited but not run: as decided, they run at the end of M12.
