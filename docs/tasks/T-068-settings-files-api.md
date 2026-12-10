---
id: T-068
title: odoo.conf and requirements.txt as versioned files in the API
area: api
status: todo
depends_on: [T-067]
---

# T-068: odoo.conf and requirements.txt as versioned files in the API

## Goal

Each instance keeps its Odoo configuration and its Python requirements as text files, with every version kept. Owners and admins save a new version, which applies through `instance_configure` with a restart, and can restore an older one. Developers read the configuration with secrets masked. The configuration is stored encrypted.

## Context

- [Decision 0004](../decisions/0004-instances-first.md), points 9 to 12.
- The M12 spec: [Settings files](../superpowers/specs/2026-12-10-instances-first-design.md#settings-files-t-068), the Roles table ("masked"), the API table, and T-066's validation rules in [Server side](../superpowers/specs/2026-12-10-instances-first-design.md#server-side-t-066).
- T-066's and T-067's Notes.
- `instance_configure` in `playbook-contract.md`.
- How T-061 applied pending settings through a run: `apps/api/src/engine/processors/` and its `instance-configure.spec.ts`. The pending, applied and failed logic carries over to versions.
- The secrets encryption provider (T-009).

The owner allows this task to edit the engine area for the configure job and the update job's variables.

**Branch:** start from T-067's branch.

## Deliverables

1. **Storage:** a `settings_versions` table as the spec's Model describes. `odoo_conf` text is encrypted with the secrets provider, `requirements` plain. At most 50 versions per kind and instance, oldest deleted first.
2. **Validation in one module,** shared by both endpoints and covered by unit tests. It applies T-066's rules for both files, plus T-061's type checks on known keys:
   - `workers`, `max_cron_threads` and the time limits are whole numbers
   - memory limits are bytes
   - `log_level` is one of Odoo's levels
   - `server_wide_modules` includes `base` and `web`

   Errors carry `{line, key?, message}`, never a value.
3. **Endpoints,** for each `kind` (`odoo-conf`, `requirements`):
   - **`GET …/settings/:kind`** returns:
     - `managed`: the instance's `managedConf`, for `odoo-conf` only
     - `text`: the current applied text
     - `pending`: null, or `{versionId, runId}`
     - `lastFailed`: null, or `{versionId, runId, error}`, if newer than the applied one
     - for `requirements`: `repositories`, each attached repository's `requirements.txt` from the last update

     **For developers,** `odoo-conf` values whose key matches the spec's mask rule read `********`, both in `text` and in versions.
   - **`PUT …/settings/:kind`** takes `{text, basedOn}`:
     - owners and admins only (production included), otherwise 403
     - `basedOn` must be the current applied version's id, otherwise 409, so two editors can't overwrite each other
     - 409 while any run is active on the instance
     - unchanged text answers 200 without a run
     - otherwise it stores a `pending` version, queues `instance.configure`, and answers 202 with the version and run
   - **`GET …/settings/:kind/versions`:** paginated, with id, status, created by and at, and text (masked as above). Restoring is a `PUT` of an old version's text: no extra endpoint.
4. **The job:**
   - `instance.configure` passes the instance's current `odoo_conf` and `requirements` texts, with the pending one in place of its kind.
   - **On success** the version becomes `applied` and `managedConf` is refreshed. **On failure** it becomes `failed`, with the run's error.
   - Activity: `settings.queued`, `settings.applied` and `settings.failed` name the file.
   - Live changes refresh the page.
   - **Every update** passes the applied texts as `zill_odoo_conf` and `zill_requirements`, leaving out `smtp_*` lines while mail is caught. They stay stored, and apply again in production.
5. **Docs:** the domain model gets the files and their rules. Regenerate `openapi.json`.

## Acceptance criteria

1. **Unit tests:**
   - every validation refusal and type check, with line numbers
   - the mask rule
   - the `basedOn` conflict
   - pruning to 50 versions
2. **API e2e:**
   - a developer reads `smtp_password = x` as `********`, and gets 403 on `PUT`
   - an admin saves on production and gets 202
   - a stale `basedOn` gets 409
   - an invalid line gets 400 with its line number
   - another team's instance gets 404
   - restoring an older version's text works
3. **A deploy spec against the test server,** rewritten from `instance-configure.spec.ts`:
   - save `workers = 2` with a comment, and it applies: the file on the server holds the comment
   - save `workers = abc`: the version fails, the applied text stays, and the instance still answers
   - save requirements with `tabulate==0.9.0`, and it installs. Remove it, and it's uninstalled.
   - a following Update now keeps the applied files
4. **Lint, `tsc`, the build and the full API suite pass,** deploy specs included. Times go in the Notes.

## Out of scope

- The editor and diff UI (T-070).
- Moving secrets out of `odoo.conf` into a separate store.

## Notes
