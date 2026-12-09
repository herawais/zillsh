---
id: T-061
title: Instance settings in the API, and the job that applies them
area: api
status: todo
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
