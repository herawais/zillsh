---
id: T-062
title: Odoo configuration and Python packages in the instance's Settings tab
area: web
status: done
depends_on: [T-061]
---

# T-062: Odoo configuration and Python packages in the instance's Settings tab

## Goal

The instance's Settings tab gets two new sections, "Odoo configuration" and "Python packages". People edit them there and press "Save and restart" or "Save and install", then watch the change apply live. Developers see the values but can't change them. M10 ends here.

## Context

- The roadmap's "Next: M10", and its "Odoo configuration per instance" and "Python packages editable from the dashboard" entries.
- T-061's Notes and `GET`/`PUT …/settings` in `docs/api/openapi.json` (regenerate the client).
- `apps/web/src/components/instance-settings.tsx`, the kit (`FormSection`, `useDirtyForm`, dialogs), `lib/roles.ts`, and the live layer (T-044).
- The web brief's layout rules and `layout.spec`.

## Deliverables

1. **"Odoo configuration"** sits between Stage and the danger zone.
   - **A form:**
     - `workers`, `max_cron_threads`, `limit_memory_soft`, `limit_memory_hard`, `limit_time_cpu`, `limit_time_real`, `log_level` and `server_wide_modules`
     - each empty field shows Odoo's default as its placeholder
     - memory fields are entered in MB and sent as bytes
   - **"Custom parameters":** a table of name and value rows, with add and remove.
     - It holds every stored option the form doesn't show.
     - Refused names are explained in a line under it.
   - **A hint when `workers` is above 0:** it explains that each worker can use up to `limit_memory_hard`, inside the instance's memory limit.
   - **"Save and restart":**
     - it confirms first on production
     - it says the instance restarts, so open sessions reconnect
2. **"Python packages":**
   - The repository's `requirements.txt`, read-only. When there's none, it says so.
   - **"Extra packages":** a text area with one requirement per line, as in a requirements file. It explains that removing a line uninstalls that package unless Odoo or the repository needs it.
   - **"Save and install"** applies the change and restarts the instance, confirming first on production.
3. **Behaviour shared by both sections:**
   - Each section saves the full settings, with the other section's current values.
   - **While a change is pending,** both sections are read-only, with "Applying…" and a link to the run's log. The page follows the live events, and shows the outcome without a reload.
   - **A failed run** shows the error in place: the previous settings were kept, plus a link to the log.
   - **The API's 400s** appear on their fields or lines.
   - **Developers** (and admins on production) see the values without inputs or buttons.
4. Built from the kit. Anything new in the kit gets a unit test, and `layout.spec` covers the tab.

## Acceptance criteria

1. **Unit tests:**
   - the forms' states (empty, filled, pending, failed, read-only)
   - MB to bytes
   - the custom parameters table
   - field errors from a 400
2. Lint, `tsc`, the unit tests and the build pass.
3. **A browser test** against the test server, on a staging instance:
   - set `workers` to 2 and a custom parameter, then save and watch it apply
   - add `tabulate==0.9.0`, then save and watch it install
   - a developer sees the values read-only
   - an invalid line shows its error
4. **Milestone end:** the full browser suite passes in one run, with its time in the Notes.
5. Screenshots of both sections, plus the pending and failed states, are saved and named in the Notes.

## Out of scope

- Defaults per stage, and copying settings between instances.
- Editing the repository's `requirements.txt`. The owner rejected it.

## Notes

**Built** (in `apps/web/` only; nothing in `apps/api/`, `infra/` or `docs/api/`):

- **Client:** `schema.d.ts` regenerated from T-061's `openapi.json` (`GET`/`PUT …/settings`, the `settings.*` kinds).
- **`lib/instance-settings.ts`:**
  - The eight fields, with Odoo's defaults as placeholders: `workers` 0, `max_cron_threads` 2, memory 2048 and 2560 MB, CPU 60 s, real 120 s, `log_level` info, and `server_wide_modules` `base,web` on 16.0 and 17.0 or `base,rpc,web` from 18.0.
  - MB to bytes and back, in Odoo's MB (1024 × 1024). An untouched memory field is sent back exactly as stored.
  - Stored options become fields and rows and go back the same way. Rows left wholly empty are dropped.
  - Package lines drop blank lines and keep a map from the API's `index` to the text area's line.
  - A 400's `errors` land on an option's field, its row, a line, or the section.
  - `runError`: why a run failed, read from its log. It takes the last failed task that was not ignored, and shows its stderr's last lines, else its `msg`.
- **`components/instance-configuration.tsx`** (client), between Stage and the danger zone:
  - **"Settings change":** one block above both sections for the latest settings run. It shows "Applying…", "The last change failed" (the instance kept its previous settings, and why, from the log), or "Settings applied" with its time. "View log" opens the run's log in place and follows it every second until the run ends.
  - **"Odoo configuration":**
    - the eight fields, with `log_level` a select
    - the workers hint under the first row: each worker may use up to the hard limit, all inside the instance's memory limit, with the product and whether it fits
    - "Custom parameters"
    - "Save and restart", which asks first on production
  - **"Python packages":** the repository's `requirements.txt` as text ("The repository has no requirements.txt." for `""`, "Not known yet…" for null), "Extra packages" (one requirement per line), and "Save and install", which asks first on production.
  - **Shared behaviour:**
    - Each section `PUT`s the full settings, with the other section's stored values.
    - A 202 makes both sections read-only, showing the values being applied, with "Applying…" under each.
    - A 200 says "Nothing changed, so nothing was applied."
    - A 409 or 403 shows the API's message in the section that saved.
  - **Live:** the settings are read again on mount (a hidden page hears no events), on `changed { kind: "instance", id }` and on `reset`. Answers that arrive out of order are dropped. If the run log sees the run end while the settings still say pending, it reads them again: a safety net for a missed event.
  - **Read-only view:** developers, and admins on production, get the same sections as definition lists and tables, without inputs or buttons, under "Only owners and admins can change these settings." (or "Only owners can change the settings of a production instance.").
- **`components/custom-parameters.tsx`:**
  - The name and value table, with "Add parameter" and an icon button per row ("Remove parameter N").
  - Errors show under their row.
  - Under the table, a line lists the refused names, and adds `smtp_*` on stages that catch mail.
  - Locked rows hold the `smtp_*` options kept from production, shown without inputs and sent back unchanged.
  - `ParameterValues` is the read-only table.
- **Elsewhere in `apps/web/`:**
  - `instance-settings.tsx` reads the settings on the server, beside the instance.
  - `roles.ts` gains `canEditInstanceSettings`.
  - `useDirtyForm` gains `check()`, because a row removed fires no input event.
  - shadcn's `textarea` is added, on `bg-card` like the inputs.
  - `settings.applied` and `settings.failed` toast (success and error).
  - An applied run gets the green dot in activity feeds.
  - The Activity kind filter gains "Settings".
- **Browser test:** `e2e/settings.spec.ts`, in a new `settings` Playwright project between `pipeline` and `layout`, on the `staging` instance (`playwright.config.ts`, `apps/web/AGENTS.md`). It saves screenshots to `test-results/settings/`.
- **Pre-existing e2e race, fixed:** once `main` is production, the team Overview lists it under "sample-addons", linking to the instance. `pipeline.spec`'s `beforeAll` clicked "sample-addons" before the Projects list rendered and landed on the instance. That failed the baseline run. It, `backups.spec` and the new spec now wait for the Projects heading.

**Decisions taken here** (nothing from open.md applied):

- **The run's log is shown in place.** The dashboard has no page for one run: a server page shows only its latest run, and its runs list does not open rows. Following the run in the tab itself also serves "watch it apply".
- **One status block for the run.** A single run applies both sections, so one block holds the run's state and log, and each section only says "Applying…" under itself.
- **"With the other section's current values"** is read as its stored values. Unsaved edits in the other section are not sent, and are dropped once a change starts applying.
- **Credentials are hidden.** An option whose name contains `pass`, `secret`, `token` or `key` is typed into a password field, and shown as dots when read-only. The dashboard's rule is that a stored secret is never shown again.
- **Checked in the browser before sending:** a custom row named after a field above, or a name given twice. Everything else is left to the API.
- **The remove button is an "×" beside each row.** It edits the unsaved form, not a stored record. `layout.spec` checks text, not `aria-label`, and passes.
- **The label is "Cron threads", after `max_cron_threads`.** "Cron workers" contained "Workers", so the two fields shared a locator name.

**Verified** (each in this worktree's own Compose project `t-062`, ports 3100/3101):

- **Criterion 1: pass.** All in `dc run --rm dev pnpm --filter @zill/web test`:
  - `lib/instance-settings.test.ts`, 9 tests: MB to bytes and back, exact for amounts that are not whole MB; fields and rows both ways; row problems; defaults by version; package lines; a 400 mapped to option, row, line and section; a 400 without `errors`; `runError` on a pip failure, on a failed start printed over several lines, and on a log without one.
  - `components/instance-configuration.test.tsx`, 13 tests: empty; filled, saving with memory in bytes, then Applying… and the outcome through a `changed` event; another instance's event ignored; pending, read-only, with the log read only when asked and the settings read again once the log sees the run end; failed, with why and the kept settings; a 400 on its line, field and row; a 409 as a whole; row problems stopping the save; "Nothing changed"; Cancel; production asking before it restarts and before it installs; `smtp_*` locked and sent back; read-only for developers.
  - `components/custom-parameters.test.tsx`, 5 tests: add, edit and remove; errors by name; the refused-names line; password fields and locked rows; the read-only table.
  - `live/toasts.test.tsx`, plus 1 test: settings outcomes toast, the queued kind does not.
- **Criterion 2: pass.** `dc run --rm -T dev sh -c 'cd apps/web && pnpm lint && pnpm exec tsc --noEmit -p tsconfig.json && pnpm test && pnpm build'` gave: eslint clean, tsc clean, **51 files, 203 tests passed**, "✓ Compiled successfully", and every page generated (36/36). Exit 0.
- **Criterion 3: pass.** `e2e/settings.spec.ts`, 4 tests on `staging` against the test server, 26 s alone:
  - **Workers and a custom parameter:**
    - `workers` set to 2 (placeholder 0) and the hint shown
    - a custom parameter `db_maxconn = 32` added
    - "Save and restart" gives Applying… with both sections read-only, then "Settings applied" and the values back in the form
    - the toast arrives, with no reload (a page mark survives)
    - `odoo.conf` has `workers = 2` and `db_maxconn = 32`
  - **An invalid line, then tabulate:**
    - `-e git+…` on text area line 3 shows "Line 3 must be a package name…" on the field, keeps the text, and makes no new run (`lastRun.id` unchanged)
    - fixed to `tabulate==0.9.0`, it installs while "View log" follows "Install the Python packages…" live
    - `extra-requirements.txt` holds it, and `pip show tabulate` reports 0.9.0
  - **A developer** (`sol@example.com`) sees `workers` 2, `db_maxconn` 32 and `tabulate==0.9.0`. There are no spinbuttons, textboxes or comboboxes on the tab and no buttons in the two sections, and the reason line appears twice.
  - **A failed run**, beyond the criterion: `zillsh-no-such-package==1.0` fails pip in about 10 s.
    - "The last change failed" appears, with pip's "Could not find a version…" under the task's name, and the failure toast.
    - The previous settings stay editable.
    - `odoo.conf` still has `workers = 2`, and the unit is active.
- **Criterion 4: pass.** The full browser suite passed in one run, from a fresh stack, at commit `94926a1`:
  - Commands: `dc down -v`, `dc up -d --wait postgres redis testserver s3`, `dc up -d api web`, the health wait, then `dc run --rm -T e2e npx playwright test`.
  - Result: **45 passed (30.0 min)**, exit 0, from 02:54:27 to 03:24:27. No retries, nothing flaky. `layout` passed, with the instance's Settings tab among the tabs it walks.
  - A `curl: (22) … 502` on stderr comes from `backups.spec`'s XML-RPC `expect.poll` while Odoo restarts after the restore. The poll retries, and the test passed first time.
- **Earlier runs, for the record:**
  - A baseline full run with the components live but no new spec: 35 passed, 1 failed (the `pipeline.spec` race above), 5 did not run, 24.7 min.
  - The new spec alone failed twice before it passed. First, a locator: "Workers" also matched "Cron workers". Second, it expected no `requirements.txt`, but the fixture repository has one with `tabulate==0.9.0`.
  - `layout` alone, on the state left behind: 1 passed, 22.3 s.
- **Criterion 5: pass.** Screenshots from the final run, at 1280 px, full page:
  - `/private/tmp/claude-501/-Users-mohammad-Documents-zill/40feeacd-caf3-4f81-9c37-7d25bd18b381/scratchpad/m10-screens/settings-sections.png`: both sections filled in, as an owner on staging, after tabulate was applied, with the run's log open
  - `/private/tmp/claude-501/-Users-mohammad-Documents-zill/40feeacd-caf3-4f81-9c37-7d25bd18b381/scratchpad/m10-screens/settings-pending.png`: Applying…, both sections read-only
  - `/private/tmp/claude-501/-Users-mohammad-Documents-zill/40feeacd-caf3-4f81-9c37-7d25bd18b381/scratchpad/m10-screens/settings-failed.png`: the failed run, why, and the kept settings
  - `/private/tmp/claude-501/-Users-mohammad-Documents-zill/40feeacd-caf3-4f81-9c37-7d25bd18b381/scratchpad/m10-screens/settings-developer.png`: a developer's read-only view

**For the coordinator:**

- **api (security), proposed task:** `GET …/settings` returns every option value in clear to every member, developers included. A production `smtp_password` saved as a custom parameter is readable through the API by developers, who may not change it. The dashboard hides such values, but that is only cosmetic. Proposal: mask credential-like values for those who may not edit them, or make them write-only as other secrets are.
- **Surprising:**
  - The fixture repository's `requirements.txt` already names `tabulate==0.9.0`, so the extra line is redundant there. The spec checks `extra-requirements.txt` to prove the instance's own list.
  - A failed pip run ends in about 10 s, unlike a failed start, which takes about 3 min. That kept the failed state cheap enough for the suite.
- **For the platform area:** no new dependency with an install script; `pnpm-workspace.yaml` is untouched.
