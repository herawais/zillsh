---
id: T-062
title: Odoo configuration and Python packages in the instance's Settings tab
area: web
status: todo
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
