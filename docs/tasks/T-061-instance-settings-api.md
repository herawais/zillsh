---
id: T-061
title: Instance settings in the API, and the job that applies them
area: api
status: done
depends_on: [T-060]
---

# T-061: Instance settings in the API, and the job that applies them

## Goal

Each instance stores its Odoo options and its extra Python packages. Owners and admins change them through the API, and production only by owners. Saving queues a run of T-060's `instance_configure`. The saved values count only once that run succeeds: a failed run keeps the previous ones, matching the playbook's rollback. Deploys pass the stored values, so they survive every build.

## Context

- The roadmap's "Next: M10", "Odoo configuration per instance" and "Python packages editable from the dashboard".
- T-060's task file and Notes, and the `instance_configure` section of `playbook-contract.md`: its variables, refusals and result.
- `apps/api/src/modules/projects/`: the instance entity, `instances.controller.ts`, roles, and how a deploy run is queued and recorded.
- `apps/api/src/engine/jobs.ts` and `processors/instance-jobs.ts`: the deploy and remove processors, the per-server lock, Runs, and activity at transitions (T-041).
- `apps/api/src/modules/activity/kinds.ts`, and the live event stream (T-040).
- The domain model's Roles table.

The owner allows this task to edit the engine area (`apps/api/src/engine/`): the new job in `jobs.ts`, its processor, and the deploy processor passing the settings.

## Deliverables

1. **Storage,** with a migration:
   - **Applied settings:** `odooOptions` (name to string) and `pythonPackages` (a list), both empty by default.
   - **Pending settings,** empty when nothing is being applied, plus the Run applying them.
   - **`requirements`:** the repository's file from the last successful deploy's result.
   - A new instance, a staging copy included, starts with empty settings.
2. **Validation in one module,** used by the endpoint and covered by unit tests. It enforces T-060's rules: the name pattern, one-line values up to 1024 characters, the refused names, `smtp_*` while the stage catches mail, and at most 50 requirement lines with no options, direct references or paths.
   - Known options get a type check too:
     - `workers`, `max_cron_threads`, `limit_time_cpu`, `limit_time_real` and `limit_request`: whole numbers of 0 or more
     - `limit_memory_soft` and `limit_memory_hard`: whole numbers of bytes
     - `log_level`: one of Odoo's levels
     - `server_wide_modules`: comma-separated module names, including `base` and `web`
   - Errors name the field and the line, so the form can show them in place.
3. **Endpoints,** under the instance's existing path, scoped to the team:
   - **`GET …/settings`,** for every member: `{ odooOptions, pythonPackages, requirements, pending }`. `pending` is null, or `{ odooOptions, pythonPackages, runId }`.
   - **`PUT …/settings`** takes `{ odooOptions, pythonPackages }`:
     - **Who:** owners and admins, and on a production instance only owners. Anyone else gets 403.
     - **While a change is pending:** 409.
     - **When nothing changed:** it answers without a run.
     - **Otherwise:** it stores the values as pending, queues the run, and answers 202 with the run.
   - Regenerate `openapi.json`.
4. **The job** `instance.configure` (`{ instanceId, runId }` in `jobs.ts`) and its processor:
   - It holds the per-server lock like every run, and passes the pending settings and the instance's other variables to `instance_configure`.
   - **On success:** pending becomes applied.
   - **On failure:** pending is cleared, and the applied values stay as they were.
   - It records activity (for example "Settings applied" or "Settings failed", linking to the run's log) and sends live events, so the page updates.
   - A run that a restart interrupted is failed as today, and its pending values are cleared.
5. **Deploys** pass the applied `zill_odoo_options` and `zill_python_packages`, and store `requirements` from the result.
6. **Fixes found by T-060** (see its Notes), all in the engine area:
   - **First,** the deploy specs (`instance-jobs`, `backup-jobs`, `stage-builds` and any other) post `/setup` without the setup token that T-049 made mandatory, so they have failed since M8. Pass the token, then run them on `main` as it is, which includes T-060, before your changes.
   - **Template injection, a security fix:** Ansible renders `{{ }}` in any value it reads from `vars.json`, and lookups run in the control plane. `ansible-runner.ts` must therefore write every string value tagged `!unsafe`, which is valid for `-e @file` because the file is read as YAML. That covers option values, packages, repository URLs, emails, the deploy key and every future variable. Add a test showing that a value of `{{ lookup('pipe','id') }}` reaches the server literally, and that deploys, backups and the multi-line deploy key still work. As a second guard, option values may not contain `{` or `}`.
   - **`requirements`** may contain anything, NUL included: strip `\u0000` before storing it, and serve it as text only.
   - **SMTP options while mail is caught:** the playbook refuses `smtp_*` while `zill_mail_catcher` is true. A production instance moved to staging could otherwise fail every deploy, so the engine leaves `smtp_*` options out while the stage catches mail. They stay stored, and apply again in production.
   - Every deploy must pass the applied settings. A deploy without them writes a plain `odoo.conf` and uninstalls the extras.
7. **Docs:** the domain model notes the settings, and the Roles table gets a row for editing an instance's settings.

## Acceptance criteria

1. **Unit tests** cover the validation: every refused case, every typed option and the error shapes.
2. **API e2e:**
   - members read
   - developers get 403 on `PUT`
   - admins get 403 on production and succeed on staging
   - a pending change gets 409
   - an unchanged `PUT` makes no run
   - invalid input gets 400 with the field named
   - another team's instance gets 404
3. **A deploy spec against the test server,** since the engine changed:
   - `PUT` with `workers: "2"` and `tabulate==0.9.0` succeeds, the settings become applied, and the activity says so
   - then `workers: "abc"`: the run fails, the applied values keep `workers: "2"`, and the instance still answers
   - a following deploy keeps the applied settings, and `requirements` is filled
4. **The `!unsafe` test** above passes.
5. Lint, `tsc` and the API suite pass, with every deploy spec (instances, stages, backups), now that they run again. A failure that traces to T-060's playbooks goes in your Notes for the coordinator, not into a fix in `infra/ansible/`.

## Out of scope

- The dashboard (T-062).
- Defaults per stage, and copying settings between instances.

## Notes

**Built** (api and engine areas only; nothing in `infra/ansible/` or `apps/web/`):

- **Deliverable 6 first.** The three deploy specs send `token: SETUP_TOKEN` to `/setup`. Then `vars.json` is tagged `!unsafe` (`ansible-runner.ts`, `varsFile()`): **the whole mapping, not each value.** Ansible 2.22 reads a tagged *scalar* as if it were unquoted: `!unsafe "17.0"` is the float 17.0, `!unsafe "2"` the int 2, `!unsafe "true"` a bool (probed in the dev container with `type_debug`; the first try, tagging each string, failed the runner spec with `"workers": 2`). A tagged mapping keeps every type and is never rendered, at any depth, so it covers options, packages, repository URLs, emails, the deploy key and every future variable. DEL, the C1 controls, NEL, U+2028/2029, the BOM and U+FFFE/FFFF are escaped as `\uXXXX`, since YAML refuses or folds them where JSON does not. The engine brief says so.
- **Storage** (migration `InstanceSettings1796848946543`), on `instances`: `odoo_options` jsonb `{}` and `python_packages` jsonb `[]` (applied), `pending_settings` jsonb or null, `settings_run_id` (FK to `runs`, `ON DELETE SET NULL`: the run applying `pending_settings`, or the last one that did), `requirements` text or null. New instances, staging copies included, start empty from the column defaults.
- **Validation:** `src/modules/projects/instance-settings.ts`, one module used by the endpoint: T-060's rules, the typed options, `{`/`}` refused, and errors naming field and line.
- **Endpoints:** `GET`/`PUT /teams/:teamId/instances/:instanceId/settings` (`InstanceSettingsService`), `openapi.json` regenerated.
- **Job:** `instance.configure` `{ instanceId, runId }` in `jobs.ts`; `InstanceConfigure` in `processors/instance-jobs.ts`, dispatched under the per-server lock. On success `pending_settings` becomes the applied settings, on failure it is dropped; either way `changed instance` and `settings.applied` or `settings.failed`. `StaleRuns` also drops the pending settings of interrupted runs.
- **Deploys** pass the applied `zill_odoo_options` (without `smtp_*` while the stage catches mail) and `zill_python_packages`, and store `requirements` from the result, NUL stripped, at most 64 KB.
- **Activity:** new kinds `settings.queued` (api, the actor who saved), `settings.applied`, `settings.failed` (engine); the last two are toast kinds.
- **Docs:** `domain-model.md` (Settings in the glossary, the Instance fields, two Roles rows, two rules), `docs/api/events.md` (the kinds, the `settings` group), `docs/api/README.md` ("Instance settings": statuses, the 400 format, the rules).

**Decisions taken here** (none reopens a settled one; nothing in open.md applied):

- **`smtp_*` kept from production:** on a stage that catches mail, an `smtp_*` option is refused unless it is already applied with the same value. Otherwise a production instance moved to staging could not save any other change, since the dashboard sends the full settings. The engine leaves them out of both playbooks there.
- **409 for an instance never deployed** (`current_build_id` null: `instance_configure` would fail with "never deployed"), and for one being removed, besides a pending change.
- **`lastRun`** (`{ id, status, finishedAt }`, the latest settings run) is in `GET` besides the task's four fields. Without it the dashboard cannot show a failed run, or link its log, after a reload, since `pending` is cleared when the run ends.
- **`settings.queued`** is recorded too, like every other queued kind: it is the record of who changed the settings.
- **Activity links** go to the instance's settings page (`/teams/:t/projects/:p/instances/:i/settings`): the dashboard has no page for one run. The log is `GET /teams/:t/servers/:s/runs/:runId`.
- **The instance's status stays as it is** during a settings run (no `deploying`): `pending` says a change is applying.
- **Package lines at most 200 characters,** stricter than the playbook. It also bounds the pattern's backtracking (the marker and the trailing spaces overlap, quadratic on a long line). Values with lone surrogates are refused: YAML would load them as invalid text.
- **"Nothing changed"** compares options in any order and packages in theirs.
- No `run_failed` notification for a failed settings run: the person who saved is watching it, and it toasts.

**Verified** (each `dc run --rm dev pnpm --filter @zill/api …` in this worktree's own compose project, ports 3100/3101):

- **Baseline, deliverable 6:** with the token fix only, on `main` as merged with T-060 (commit `9711f59`, run from a `git archive` copy so later edits could not leak in): `test src/engine/processors/{instance-jobs,stage-builds,backup-jobs}.spec.ts` → 3 files, **7 passed**, exit 0. Times: `backup-jobs` 19.0 min (with the first bootstrap of a fresh test server), `instance-jobs` 9.2 min, `stage-builds` 30.1 min.
- **Criterion 1: pass.** `test src/modules/projects/instance-settings.spec.ts` → **10 passed**: every refused name (pattern, all 22 managed, `smtp_*` on a mail-catching stage, kept and changed), every refused value (non-text, 1025 characters, newline, CR, tab, NUL, DEL, C1, `{{ }}`, `{%`, `}`, a lone surrogate), every typed option with good and bad values, the package rules (not a list, 51 lines, 25 refused lines from `-e .` to `x (>=1.0)`, non-text, 201 characters) and accepted ones, and the error shapes and messages.
- **Criterion 2: pass.** `test test/instance-settings.e2e-spec.ts` → **7 passed**: owner, admin and developer read (`{ odooOptions: {}, pythonPackages: [], requirements: null, pending: null, lastRun: null }` for a new instance); developers get 403 on staging and production; an admin gets 403 on production ("Only owners change the settings of a production instance") and 202 on staging, with a queued `instance_configure` run, the `instance.configure` job `{ instanceId, runId }` and a `settings.queued` activity; a second `PUT` while pending gets 409; the owner gets 202 on production; an unchanged `PUT` (options reordered) gets 200 and no new run; invalid input gets 400 with the exact body (`message` sentences and `errors` with `field` and `option`/`index`), and wrong shapes and `{{ }}` get 400, no run; `smtp_*` kept through a move to staging (same value 202, new value 400); a never-deployed instance and a removing one get 409; another team's instance gets 404 through either team's path.
- **Criterion 3: pass.** `test src/engine/processors/instance-configure.spec.ts` → **1 passed**, 10.1 min. Runs, in order: bootstrap 17 s, first deploy (production, fresh) 6 min, `PUT` → `instance_configure` success 7 s, the probe run success 7 s, `workers: "abc"` failed after 3 min 7 s, the interrupted run, a staging deploy 16 s, removal 4 s. What it checks:
  - The deploy's `requirements` is `tabulate==0.9.0`; the settings start empty.
  - `PUT` `{ workers: "2", smtp_server: … }` and `["tabulate==0.9.0"]` → 202; the run succeeds; `GET` shows them applied, `pending: null`, `lastRun` success; activity `settings.queued`, `settings.applied`; exactly two `changed instance` events (the save, the outcome); `odoo.conf` has `workers = 2` and the SMTP line; `extra-requirements.txt` is `tabulate==0.9.0`; at least 4 `odoo-bin` processes; `/web/login` 200 through Nginx.
  - `workers: "abc"` through the API → 400 naming `odooOptions.workers`. Queued behind the API: the run fails with "The previous settings were restored", `settings.failed`, the applied settings keep `workers: "2"`, `lastRun` failed, `odoo.conf` has `workers = 2`, `/web/login` 200.
  - An interrupted run (`StaleRuns.sweep()`): failed, pending dropped, applied unchanged.
  - The following deploy, on staging: `requirements` filled, `odoo.conf` keeps `workers = 2` and the probe line, has Mailpit's `smtp_server = 127.0.0.1` and not the stored SMTP server (the playbook would have refused it), which `GET` still shows; `extra-requirements.txt` is `tabulate==0.9.0` again; `/web/login` 200.
- **Criterion 4: pass.** `test src/engine/ansible/ansible-runner.spec.ts -t "unsafe|as written"` → 2 passed. One checks the file's text; the other runs a playbook of the test's own against the test server, which copies its variables there as JSON: `{{ lookup('pipe','id') }}`, a `touch` lookup, a `{% %}` block, a multi-line OpenSSH key, `"17.0"`, `"2"`, `"true"`, `"no"`, `"null"`, `"1234567"`, `"1e3"`, odd characters, a number and a bool all come back identical, and the `touch` never ran in the control plane. With the tag removed (`varsFile` writing plain JSON), the same test fails: the lookup was rendered. With the real playbook: the configure spec's `x_probe = {{ lookup('pipe','id') }}` reached `odoo.conf` literally, the log has no `uid=`, and the later deploy kept it. Deploys, backups and the multi-line deploy key work with the tag: criterion 5's suite.

**For T-062 (the dashboard):**

- **Read:** `GET /teams/:teamId/instances/:instanceId/settings`, every member → `InstanceSettingsDto` `{ odooOptions: {name: value}, pythonPackages: string[], requirements: string | null, pending: { odooOptions, pythonPackages, runId } | null, lastRun: { id, status, finishedAt } | null }`. `requirements` is `""` when the repository has no file and null before the first successful deploy; show it as text only.
- **Save:** `PUT` the same path with `{ odooOptions, pythonPackages }`, always the full settings (both sections). 202 with the same DTO and `pending.runId`; 200 with no run when nothing changed; 403 for developers, and admins on production (`stage` comes from `GET /teams/:t/instances/:i`); 409 while `pending` is set, while the instance is removing, or before its first successful deploy (`message` says which); 404 outside the team.
- **A 400** is `{ statusCode, error, message: string[], errors: [{ field: "odooOptions" | "pythonPackages", option?: string, index?: number, message }] }`. `option` is the option's name; `index` the 0-based position in the `pythonPackages` you sent, so keep the text area's lines mapped to it, dropping blank lines before sending (an empty line is refused). `message` holds the same errors as sentences (`odooOptions.workers must be a whole number of 0 or more`) for `apiErrorMessage`. Wrong shapes (missing field, unknown field) get the plain ValidationPipe 400 without `errors`.
- **Live:** follow `changed` `{ kind: "instance", id }` (the save, and the run's end) and refetch the settings; activity `settings.queued` (no toast), `settings.applied` and `settings.failed` (toast kinds). Activity links point at `/teams/:t/projects/:p/instances/:i/settings`.
- **States:** pending: `pending !== null` (`lastRun.status` queued or running). Failed: `pending === null && lastRun?.status === "failed"`: the instance kept `odooOptions`/`pythonPackages`. The log: `GET /teams/:t/servers/:serverId/runs/:lastRun.id?logOffset=N` ([logs.md](../api/logs.md)), with the instance's `serverId`.
- **Surprising:**
  - A failed start takes about 3 min 10 s (the playbook waits for Odoo); a successful run about 7 s.
  - `workers: "abc"` never reaches a run: the API refuses typed options. A bad custom parameter (`db_maxconn: "abc"`) does, and fails with the rollback.
  - Memory options are bytes. An `smtp_*` option stored in production stays in `odooOptions` on staging and must be sent back unchanged; changing it there is a 400.
  - Packages compare in order: reordering lines counts as a change (a run and a restart).
  - Each run restarts Odoo, even one that only changes packages.

**Criterion 5 and findings for the coordinator:**

- **Criterion 5: pass.** `dc run --rm -T dev sh -c 'cd apps/api && pnpm lint && pnpm exec tsc --noEmit -p tsconfig.json && pnpm build && pnpm test'` (testserver and s3 up): lint "Found 0 warnings and 0 errors", tsc and build clean, then **41 files, 206 tests passed**, exit 0, 41.4 min. Every deploy spec ran with the tagged `vars.json`: `backup-jobs` (4 tests, 6.8 min: deploy, backup to S3, restore), `instance-jobs` (6.7 min: deploys with the multi-line deploy key, a wrong key refused, removal), `stage-builds` (2 tests, 18.7 min), `instance-configure` (7.7 min), `server-bootstrap`, and the runner spec (7 tests). The Mac slept several times during `stage-builds`, which shows as BullMQ "could not renew lock" lines on stderr; the spec passed regardless. Nothing traced to T-060's playbooks failed.
- **For the ansible area (proposed follow-ups, nothing edited there):**
  - **`playbook-contract.md`'s `!unsafe` rule** says the engine "tags every variable that holds text". Tagging a string variable that way changes its type in Ansible 2.22 (`!unsafe "17.0"` is a float, `"8100"` an int, `"true"` a bool), which would break `zill_odoo_version`, `zill_repo_commit` and others. Its example tags only an object and a list, which is safe. Proposal: say to tag the whole mapping, as the engine now does, and never a scalar.
  - **After a failed `instance_configure`,** the server's `extra-requirements.txt` holds the failed run's list (it is written once pip succeeds, before the start that fails, and the rollback restores only `odoo.conf` and the site), while Zillsh's applied list is the previous one. The next deploy or configure puts it right: the configure spec's following deploy reported "Record the instance's extra Python packages: changed". T-060 documented this; restoring that file in the rollback too would keep the two in step.
- **Other observations:** `StaleRuns` also marks the server `failed` for any interrupted run, a settings run included (unchanged, as before). `server-bootstrap.spec.ts` is not Prettier-formatted on `main`; left alone.
