---
id: T-068
title: odoo.conf and requirements.txt as versioned files in the API
area: api
status: done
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

### What was built

- **Storage:** `settings_versions` (migration `1796904103222-SettingsVersions`, generated; `migration:generate` reports no drift after it): id, instance (cascade), kind (`odoo_conf` or `requirements`), text, status (`pending`, `applied`, `failed`), run (set null), error, created by, created at. The `odoo_conf` text is encrypted with `SecretBox`; `requirements` is plain. The current file is the latest `applied` version. Each save prunes the file to 50 versions: the newest, and always the applied one.
- **One module for the rules,** `src/modules/instances/settings-files.ts`, pure, used by `PUT` and by the jobs:
  - the playbook's `odoo_conf_problems` and `requirements_problems`, ported line by line from `filter_plugins/odoo_instance.py`: line splitting at line feeds, control characters (a lone carriage return included, tab allowed outside values), indented lines, `key: value`, `[section]`, key names, the 22 managed names, `smtp_*` while mail is caught, duplicate keys, values (1024 code points, no control characters, `{` or `}`), 64 KB, and the requirement line pattern with the archive guard, 100 requirement lines;
  - T-061's type checks of `workers`, `max_cron_threads`, `limit_time_cpu`, `limit_time_real`, `limit_request` (whole numbers), `limit_memory_soft` and `limit_memory_hard` (bytes), `log_level` (Odoo's levels) and `server_wide_modules` (module names including `base` and `web`);
  - problems as `{line, key?, message}`, never a value;
  - `confForServer` (no `smtp_*` lines while mail is caught), `maskConf` (the developers' mask), `planSave` (`basedOn`, busy, unchanged) and `versionsToPrune`.
- **`settings-store.ts`:** the applied versions, decrypting, encrypting, and `runTexts`, which builds `zill_odoo_conf` and `zill_requirements` for both jobs.
- **Endpoints** (`settings.controller.ts`, `settings.service.ts`): `GET`, `PUT …/settings/:kind` and `GET …/settings/:kind/versions`, `kind` being `odoo-conf` or `requirements`. Shapes below, for T-070.
- **Roles:** two rows in `permissions.ts`: `settings` (save: owner, admin, production included) and `unmasked` (read odoo.conf in clear: owner, admin).
- **Engine** (with the owner's permission):
  - `jobs.ts`: `instance.configure` with `{versionId, runId}`, ids only.
  - `processors/instance-configure.ts`: runs `instance_configure` with the contract's variables, the pending text in place of its kind and the other file as applied, odoo.conf through `confForServer`. Success: the version is `applied` and `managed_conf` takes the run's `odoo_conf_managed`. Failure: `failed`, with the playbook's message (`processors/run-error.ts`: the last `fatal: … FAILED!/UNREACHABLE! => {…}`'s `msg`, a list joined by line feeds, or Zillsh's own line, cut at 8000 characters). A removing instance or a missing record fails the version without a run.
  - `instance-jobs.ts`: every update fixes the applied versions when its run starts and passes them through `runTexts` (no `smtp_*` while mail is caught). The update that switches Production on therefore applies them.
  - `stale-runs.ts`: a pending version whose run ended (interrupted, or finished by a process that died) takes its run's outcome: `failed` with "Interrupted: Zillsh restarted during this run", or `applied`.
- **Restore** (`backups.service.ts`) also answers 409 while a settings run of the instance is queued or running, as the spec's "Configuration runs and restores answer 409 while anything runs on the instance" says.
- **Activity and live changes:** `settings.queued` (api), `settings.applied`, `settings.failed` (engine), each "Change to odoo.conf of shop queued/applied/failed" (or `requirements.txt`), linking to `…/instances/:id/settings`, with the saver as actor. A new `changed` kind, `settings` (the version's id, with `instanceId`), on save and when the run ends; the end also sends `instance` (`managedConf`).
- **Tests:** `settings-files.spec.ts` (24), `run-error.spec.ts` (5), `permissions.spec.ts` (2 new rows), `stale-runs.spec.ts` (1 new), `test/settings-files.e2e-spec.ts` (13), and the deploy spec `src/engine/processors/instance-configure.spec.ts`, rewritten.
- **Docs:** `domain-model.md` (glossary, entity, diagram, roles, rules), `docs/api/README.md` ("Settings files", the versions list in the paging table), `events.md` (the settings kinds, the `settings` change), `openapi.json` regenerated.

### Acceptance criteria

`dc` is `docker compose -f compose.dev.yml` (project `t-068`), from the worktree. Following the owner's rule, only lint, `tsc` and the unit tests of the module just changed ran while I worked; the checks below ran once, at the end, after every commit above was made.

1. **Unit tests: pass.**
   - `settings-files.spec.ts` (24): every refusal of both files with its line number and key (control characters including a lone carriage return, indented lines, `key: value`, `[section]`, key names, the 22 managed names, `smtp_*` while mail is caught, duplicates, values, 64 KB, the requirement pattern and its archive guard, 100 requirement lines, the 200-character cap), every T-061 type check, the 100-problem cap, never a value in a problem; the `smtp_*` filter for runs (the filtered text passes the playbook's mail-catcher rule); the mask; the `basedOn` conflict (`planSave`); pruning to 50 with the applied version kept.
   - Also `run-error.spec.ts` (5), `permissions.spec.ts` (the two new rows) and `stale-runs.spec.ts` (pending versions end with their run).
2. **API e2e: pass.** `test/settings-files.e2e-spec.ts` (13): a developer reads `smtp_password = x` as `smtp_password = ********` (in the file and its versions) and gets 403 on `PUT`; an admin saves on production and gets 202, with ids only in the job and the text encrypted in its row; a stale `basedOn` (null, or another id) gets 409; an invalid file gets 400 with lines 2, 3 and 4 and no value; another team's instance gets 404 on all three endpoints; restoring the first version's text applies it. Also: 409 while a version or an update is queued, 200 without a run for unchanged text, `lastFailed`, `smtp_*` saved off production, plain requirements, 409 without a database, and the cascade when the instance is deleted.
3. **Deploy spec: deferred to the end of M12 by the owner.** `src/engine/processors/instance-configure.spec.ts` is rewritten for the files and compiles, lints and builds. Not run. It covers: `workers = 2` with comments applies and the server's `odoo.conf` holds the comments; `smtp_*` stays out while mail is caught; the `!unsafe` probe behind the API; `workers = abc` behind the API (the API refuses it with 400) fails its version, keeps the applied text, and `/web/login` still answers; `tabulate==0.9.0` installs and is uninstalled once removed (the instance has no repository, since the fixture repository's own `requirements.txt` lists tabulate); an interrupted run fails its version; a following Update now keeps both files; switching Production on applies `smtp_*`; the removal leaves no version.
4. **Lint, `tsc`, the build and the API suite: pass,** deploy specs excepted as in 3.
   - 15:15, 9 s: `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec tsc --noEmit -p tsconfig.json && pnpm exec oxlint --type-aware --deny-warnings src/ test/ && pnpm exec prettier --check "src/**/*.ts" "test/**/*.ts" && pnpm build'`: 0 warnings, 0 errors, prettier clean, build done.
   - `migration:run` then `migration:generate`: "No changes in database schema were found".
   - 15:15:53 to 15:19:31, 217 s, with `postgres redis testserver s3` up: `caffeinate -i dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run --exclude src/engine/processors/instance-jobs.spec.ts --exclude src/engine/processors/backup-jobs.spec.ts --exclude src/engine/processors/server-bootstrap.spec.ts --exclude src/engine/processors/instance-configure.spec.ts'`: **42 files, 262 tests passed**, nothing failed, so nothing was rerun. That includes `ansible-runner.spec.ts` (7, 173 s), which needs the test server but deploys no Odoo.
   - Not run: the four deploy specs excluded above.

### My small decisions

- **The filter plugin has no tests of its own,** so "its tests' cases" came from T-061's unit spec (adapted from options to text lines) and from one case per rule of `odoo_instance.py`.
- **Stricter than the playbook,** on purpose (the API may refuse more, never less): a requirement line is at most 200 characters, as in T-061, which also keeps the pattern fast; `requirements.txt` is at most 64 KB, like `odoo.conf`; the request body's `text` is at most 65,536 characters.
- **`line` is null** for problems of the whole file (64 KB, 100 requirement lines, "N more problems"). After 100 problems, one more says how many follow (the playbook stops at 10).
- **Messages** are sentences without the playbook's `zill_odoo_conf line N` prefix: the line is a field, and the 400's `message` array prefixes "Line N: ".
- **Order of the checks on `PUT`:** role (403), body (400), the instance (404), being removed (409), no database yet (409), stale `basedOn` (409), busy (409), unchanged (200). Stale before busy, so an editor reloads and then sees "Applying…".
- **"Any run active on the instance"** is: an update, a settings run or a backup whose run is queued or running, or the instance `creating`, `updating` (a running restore sets it) or `removing`. A restore only queued is not seen, because its run isn't linked to the instance; it can't collide on the server, where jobs run one at a time.
- **No database, no save:** 409 until an update created the database, as restore does. Before that `instance_configure` fails ("never deployed").
- **`basedOn` is required** and null before the first version; a missing one is 400.
- **Unchanged text** is compared exactly (a trailing line feed counts). It answers 200 `{version: null, runId: null}` and stores nothing.
- **The mask** also covers commented-out options (`; smtp_password = x`), and `managed` for developers (already masked by the playbook; masking again changes nothing). The value keeps the spaces after `=`: `smtp_password = ********`.
- **`lastFailed.error`** is the failed task's `msg` from the run's log. For `instance_configure`'s rollback that is Odoo's sentence plus its last 40 log lines, which the run's log (readable by every member) holds anyway.
- **No alert** for a failed settings run (T-061 had none): it is a user's own change, shown in place and as a toast.
- **The instance's status** does not change during a settings run, as in T-061.
- **The migration** keeps the generated timestamp, `1796904103222`.

### What T-070 needs

Endpoints, under `/teams/:teamId/instances/:instanceId/settings/:kind`, `kind` = `odoo-conf` or `requirements` (anything else 404). Types are in `openapi.json`: `SettingsFileDto`, `SaveSettingsDto`, `SavedSettingsDto`, `SettingsVersionDto`, `SettingsRefusedDto`.

- **`GET …/:kind`** → `{kind, managed, text, versionId, pending, lastFailed, repositories}`:
  - `text`: the current file, `''` before the first version. `versionId`: its id, null before the first.
  - `managed` (odoo-conf): Zillsh's lines, already masked, to show locked above `text`. It leaves Zillsh's `workers` line out when the text sets `workers`. Null for requirements and before the first update.
  - `pending`: `{versionId, runId}` while a version applies: make the editor read-only, "Applying…", and link the run's log (`GET /teams/:teamId/servers/:serverId/runs/:runId`, followed as logs.md says).
  - `lastFailed`: `{versionId, runId, error}`, the latest failed version newer than the applied one: show `error` and say the previous file is still in place. It stays until a newer version applies; saving the current text again changes nothing (200), so it does not clear it.
  - `repositories` (requirements): `[{id, name, kind, requirements}]` in addons path order, for the read-only panels; `requirements` is null before an update included the repository. Show it as text.
- **`PUT …/:kind`** with `{text, basedOn}`, `basedOn` = the `versionId` the editor loaded (null when it was null):
  - 202 `{version, runId}`: the pending version. 200 `{version: null, runId: null}`: unchanged, nothing runs.
  - 400 `SettingsRefusedDto`: `errors: [{line, key?, message}]` (`line` counts the text's own lines from 1, without the managed lines; null for the whole file) and `message: ["Line 3: …"]`.
  - 409 `{message}`: stale `basedOn` ("odoo.conf changed since you opened it: reload it, then make your change again"), something running ("Something is running on this instance: save once it finishes"), no database yet, or being removed.
  - 403 for developers: hide the buttons for them.
- **Restore this version** = `PUT` with the old version's `text` and the current `versionId`.
- **`GET …/:kind/versions?limit=&offset=`**: newest first, `X-Total-Count`, no `q`; each `{id, status, text, runId, error, createdBy: {id, name} | null, createdAt}`. `status` is `pending` (show "applying"), `applied` or `failed`. At most 50 are kept.
- **The mask:** for developers, any odoo-conf value whose key contains pass, secret, token or key (any case) reads `********`, in `text`, `managed` and every version, commented-out options included. Owners and admins get clear text.
- **`smtp_*` lines** saved on an instance that isn't production stay in the file but are left out of `odoo.conf` until Production is on. The page might say so beside such lines.
- **Live changes:** `changed` with `kind: 'settings'`, `id` = the version, `instanceId`: on save and when its run ends. Refetch both files on it. The end also sends `instance` (`managedConf`). Toasts: `settings.applied`, `settings.failed`.

### Questions for the coordinator

Behaviour a user would notice, left as described above until answered:

1. **A failure stays shown.** `lastFailed` stays until a newer version applies. A user who wants to drop a failed attempt and keep the current file has no way to: saving the current text again answers 200 and runs nothing. Should that save clear `lastFailed` (for example by marking the newer failed versions as dismissed), or should T-070 only show the failure until the user edits?
2. **No settings before a database.** `PUT` answers 409 until an update has created the instance's database, so after a failed creation the files can't be prepared ahead of the retry. The other choice is to store the text as applied without a run, for the creation to pick up.
