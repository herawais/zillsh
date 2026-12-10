---
id: T-070
title: The instance's Settings tab with odoo.conf and requirements.txt editors
area: web
status: done
depends_on: [T-068, T-069]
---

# T-070: The instance's Settings tab with odoo.conf and requirements.txt editors

## Goal

The instance's Settings tab edits `odoo.conf` and `requirements.txt` as files:

- a code editor, with Zillsh's own lines locked
- a side-by-side diff before "Apply and restart"
- a history to restore from
- live progress

Developers read the configuration with secrets masked. The tab follows the full-width two-column layout.

## Context

- [Decision 0004](../decisions/0004-instances-first.md), points 9 to 12.
- The M12 spec's [Settings tab](../superpowers/specs/2026-12-10-instances-first-design.md#the-instance-record-t-069-t-070) and Roles table. Build it exactly as written.
- T-068's Notes and its endpoints in `docs/api/openapi.json` (regenerate the client).
- T-065's `FormSection`, and T-069's instance record.
- Today's `instance-configuration.tsx` and `custom-parameters.tsx`, which this task replaces.

## Deliverables

1. **Sections:**
   - General: name, server and version read-only, Domain, and the Production switch for owners, with confirms
   - Odoo configuration
   - Python requirements
   - Danger zone
2. **A code editor in the kit** (`CodeEditor`), on CodeMirror 6:
   - pin exact versions of the `@codemirror/*` packages you use, and of `@codemirror/merge` for the diff
   - INI highlighting
   - read-only ranges for Zillsh's managed lines, greyed out, with a lock mark and a tooltip explaining why
   - hints on known Odoo keys
   - line numbers
   - the API's 400 errors shown on their lines
   - `⌘S`/`Ctrl+S` opens the review
   - keyboard accessible, and themed to the kit
3. **A diff view in the kit** (`DiffView`): side by side at full width, the live text against the edit. It works for both files.
4. **The editing flow,** for both files:
   - edit, then **Review changes**, then the diff, then **Apply and restart**. On production, a confirm first.
   - `basedOn` is sent. A 409 says someone else changed the file and offers to reload.
   - **While applying:** read-only, "Applying…", a link to the run's log, and the outcome live.
   - **A failed version** shows its error and states that the previous file is still in place.
5. **History:**
   - a list of versions: when, who, status
   - view one, diff it against the current file, and **Restore this version** through the same review
6. **Python requirements:** the editor, plus a read-only panel per attached repository with its `requirements.txt` from the last update ("None" when it has none).
7. **Developers:** both files read-only, secrets as the API masks them, and no buttons.
8. **Browser test `settings`,** rewritten:
   - add `workers = 2` and a comment, review the diff, apply, and watch it succeed
   - save `workers = abc`, and watch it fail while the old file stays
   - restore the previous version from History
   - add `tabulate==0.9.0` to requirements and apply
   - a developer sees `smtp_password` masked, and no buttons
   - typing over a managed line is impossible

   `layout.spec.ts` covers the tab, the diff and History.

## Acceptance criteria

1. **Unit tests:**
   - `CodeEditor`'s read-only ranges and error marks
   - `DiffView`
   - the flow's states: clean, dirty, reviewing, applying, failed, conflict, read-only
   - History restore
2. Lint, `tsc`, the unit tests and the build pass. The new dependencies are pinned, and the lockfile is committed.
3. **The `settings` browser project passes,** with the projects it depends on.
4. **Screenshots at 1440 px,** saved and named in the Notes:
   - the editor with locked lines
   - the diff
   - History
   - applying
   - a failed version
   - the developer's masked view
   - the requirements section

## Out of scope

- Editing the repositories' own `requirements.txt`.
- Instance names, servers and versions, which are fixed at creation.

## Notes

### What was built

- **Kit** (`src/components/kit/`, with unit tests):
  - `CodeEditor` (`code-editor.tsx`, theme and languages in `code-theme.ts`), on CodeMirror 6:
    - INI and requirements.txt highlighting
    - Zillsh's lines first, greyed, locked by a transaction filter, with a lock in place of their line numbers; a refused keystroke shows a "Locked" tooltip saying why
    - the own lines numbered from 1
    - hover hints on known Odoo keys (`src/lib/odoo-conf-keys.ts`)
    - the API's 400 problems on their lines, with the message under the line
    - read-only mode, ⌘S/Ctrl+S, keyboard accessible (Tab leaves the editor)
  - `DiffView` (`diff-view.tsx`): `@codemirror/merge`'s side-by-side view, both sides read-only, − / + signs in a gutter, labels and an "N lines added, M removed" count above
  - `FormSection` gains `wide`, for the diff only: the title above, the panel across the full content width
  - forms that follow a form of sections get the rule between sections
  - `FormFooter` gains `cancelLabel` (Back) and `shortcut={false}`, so "Apply and restart" is never one keystroke away
  - `StatusPill` gains the settings words: Applying, Applied, Failed
- **The Settings tab** (`instance-settings.tsx`), in this order:
  1. General
  2. Odoo configuration
  3. Python requirements
  4. Danger zone

  Each of the two file sections is a `settings-file.tsx`, which holds the whole flow:
  - edit, then Review changes (the diff at full width), then Apply and restart (on production, after a confirm)
  - applying: the editor is read-only, "Applying…" shows with a View log toggle, and the outcome shows in place
  - a failed version, a 409 conflict with Reload, and the no-database state
  - History, in `settings-history.tsx`
  - for requirements.txt, the repositories' own files beside the editor

  `use-run-log.ts` follows a run's log. `canChangeSettings` was added to `roles.ts`.
- **General** shows name, server and Odoo version as muted text under their labels (a `dl`), not as read-only inputs.
- **Browser tests:**
  - `e2e/settings.spec.ts` and the `settings` project, after `backups` and before `layout`
  - `layout.spec.ts` entries can take a `prepare` step. New entries cover the Settings tab's History and a version compared with the current file. The tab itself is already among the instance's tabs.
  - a wide section passes the full-width rule with its title above a full-width panel
  - `instance.spec.ts` reads General's facts as terms and definitions
- **Briefs:** `apps/web/AGENTS.md` (the map, the wide section, the project chain).

### Acceptance criteria

All were run on 2026-12-10 in the t-070 stack (`dc` = `docker compose -f compose.dev.yml`), last on the final code.

1. **Unit tests:** pass.
   - `code-editor.test.tsx` (12): locked lines, refused edits and the tooltip, select-all-then-type (also on an empty file), dropping the line break Chrome adds when typing over a selection that reaches the end, problems on their lines and following them, read-only, outside updates, ⌘S
   - `diff-view.test.tsx` (5)
   - `settings-file.test.tsx` (17): clean, dirty and Cancel; reviewing and Back; ⌘S opening the review; applying with View log, then Applied live; a failed version, closed for the page view; a failed edit kept to fix; refused problems on their lines; conflict and Reload; something running; the production confirm; the developer's read-only view without buttons; no database (at render, and learnt from a 409); History restore through the review; a version, compare, restore and Back; the smtp_* hint; requirements panels
   - `form-section`, `form-footer`, `status-pill`, `instance-general` and `roles` tests were updated too
2. **Lint, `tsc`, the unit tests and the build:** pass.
   - `dc run --rm -T dev sh -c 'cd apps/web && pnpm exec eslint'`: exit 0, 6 s
   - `pnpm exec next typegen && pnpm exec tsc --noEmit`: exit 0, 6 s
   - `pnpm exec vitest run`: 60 files, 252 tests passed, 27 s
   - `dc run --rm -T dev pnpm --filter @zill/web build`: exit 0, compiled successfully
   - Pinned exactly in `apps/web/package.json`, with the lockfile committed:
     - `@codemirror/state` 6.7.6
     - `@codemirror/view` 6.44.2
     - `@codemirror/language` 6.13.1
     - `@codemirror/commands` 6.11.2
     - `@codemirror/merge` 6.13.0
     - `@lezer/highlight` 1.2.5
3. **The `settings` browser project:** deferred to the end of M12 by the owner. `e2e/settings.spec.ts` and the `layout.spec.ts` changes compile (`tsc`) and lint, but were not run.
4. **Screenshots at 1440 px:** pass. They were taken on a fresh t-070 stack (`dc down -v`, then `dc up -d --wait postgres redis testserver` and `dc up -d api web`), driven by throwaway Playwright scripts kept next to them (`shots*.spec.ts`, `shots.config.ts`), in the e2e service.
   - **The run:** the first account, then the test server bootstrapped, then one 17.0 instance created through the UI (its creation update succeeded), then the fixture repository attached with Later (no deploy).
   - **Settings runs:** one applied change (`workers = 2`, a comment and `smtp_password`) and one change that failed on purpose (`db_maxconn = abc`).
   - **Duration:** the first pass took 14.8 minutes, including the bootstrap and the instance; the failed-version pass took 3.3 minutes.

   All files are in `apps/web/test-results/T-070/` (git-ignored):

   | Criterion | Files |
   |---|---|
   | The editor with locked lines | `01-settings-tab.png` (the whole tab), `01-editor-locked-lines.png`, `01b-locked-line-tooltip.png` (a refused keystroke), `02a-editor-unsaved-changes.png` |
   | The diff | `02-diff.png`, `02b-diff-section.png`, `05a-diff-one-line-added.png` |
   | History | `06-history.png`, `06b-history-menu.png`, `06c-failed-version-view.png`, `06d-compare.png`, `06e-restore-review.png` |
   | Applying | `03-applying.png`, `03b-applying-log.png` (View log open), then `04-applied.png` |
   | A failed version | `05-failed-version.png`, `05b-failed-version-after-reload.png` |
   | The developer's masked view | `08-developer-masked.png`, `08b-developer-masked-section.png` |
   | The requirements section | `07-requirements.png`, `07b-requirements-edited.png`, with the attached repository's panel ("Not in an update yet") |

   **Screenshots taken before a later fix:**
   - `03-applying.png` was taken before the read-only editor turned muted (754d1e0), so its own lines look white there. The developer shots were retaken after.
   - The comparison (`06d`) was retaken after the date's case was fixed.

   **Bugs the screenshots found, all fixed:**
   - Select all, then type, over an odoo.conf that already had text gave continuation lines that the API refused (6dde307).
   - A comparison's description lowercased its date (9b0a6e2).
   - The failed notice pushed the diff down (9b0a6e2).
   - Read-only didn't look read-only (754d1e0).

### My small decisions

- **What is versioned and diffed:** the diff and History cover the instance's own text only. The managed lines aren't versioned; they show locked above the editor.
- **Developers:** no button that changes anything: no Review, Apply, History or Restore. They do get a notice's View log and Dismiss, which only read or hide (changed after review).
- **History's place:** History opens in the section's panel, as a plain list (not a `DataList`, which would break the list cards' left-edge rule there). Each row shows a status pill, when (a button that opens the version), "time ago · who" and a "Current" tag. Its ⋯ menu offers View, and for any version except the current and the applying one, Compare with the current file and Restore this version.
- **Restore is hidden** while a version applies or before the database exists.
- **Restoring:**
  - Compare leads to "Restore this version", then to the same review, then to Apply and restart
  - Back from a restore's review returns to that version
  - a restore sends `basedOn` = the current version
- **The review** uses the wide section: the description above says what is compared, and the diff spans the content width. Its labels are "Live file" against "Your edit", or against the version's name ("Version of Dec 10, 2026, 12:00 PM UTC").
- **A failed edit stays in the editor:** an edit saved from this page that then fails stays as unsaved changes, to fix or Cancel.
- **The failed notice** closes for the page view, as the coordinator asked. "Applied" can be closed too.
- **"View log"** opens the run's log inline, under the notices, because the dashboard has no run page. It works while applying, and on a failed version for owners and admins.
- **The outcome arrives** from the live `settings` and `instance` events. If those are missed, the end of the run's log triggers a read again.
- **Telling 409s apart:** by their message, because the API sends no code:
  - "changed since you opened it" means a conflict, with Reload
  - "no database" means the no-database state
  - anything else shows as an error in place
- **The no-database state:** the text "Available once the instance's first update has created its database", the editor read-only, and no footer.
- **Repository panels** sit beside the requirements.txt editor from `xl`, under it below. The labels are "None" for an empty file and "Not in an update yet" when no update has read it. With no repository attached, a dashed note says where they will show.
- **The smtp_* hint** shows under the odoo.conf editor whenever a line sets an `smtp_*` key on a non-production instance.
- **Changes in General:** name, server and version are a three-column `dl` with muted values. Domain and Production are unchanged.
- **Typing fixes in `CodeEditor`:**
  - typing over a selection that reaches the end of the text drops the line break Chrome adds
  - ⌘A/Ctrl+A still selects the whole file, locked lines included, so it can be copied; typing over the selection changes only the own lines
- **Line endings in the diff:** both texts are compared with a final line break, so a line added at the end doesn't mark the line before it as changed. The cost: each side ends with one empty numbered line.

### For T-071

- **Where `settings` runs:** after `backups` and before `layout`, so a full run adds about five settings runs on shop: two applies, one failure, one restore and requirements.txt. The failure relies on `db_maxconn = abc`, which the API accepts and Odoo refuses at start. This was verified in the screenshot run: the run failed with `optparse.OptionValueError: option db_maxconn: invalid integer value: 'abc'`, and the previous settings were restored.
- **What it leaves behind:** shop's odoo.conf with `workers = 2` and an `smtp_password` line, `tabulate==0.9.0` in its requirements, and a developer "Sam Settings" (sam@example.com).
- **The layout walk** gained two Settings views. A section marked `wide` is checked as title above a full-width panel.

### For the api area (not edited here)

These are possible improvements, not blockers:

- **409 bodies have no code** to tell a conflict from "no database" or "something running". The dashboard matches messages, so a `code` field would be safer.
- **`SettingsFileDto.pending` has no text.** The dashboard reads `versions?limit=1` for the applying version's text, so `pending.text` would save that call.
- **There is no run page or link** for a settings run. The log is read with `GET /servers/{serverId}/runs/{runId}`.

### After review

- **Footers:** on the Settings tab, a section's footer (General, odoo.conf, requirements.txt) shows once its form has changes, while applying, after a failure, or in a review. This is the kit's opt-in `FormFooter onlyWhenDirty`; other forms are unchanged. The layout walk types in odoo.conf to check the footer.
- **Developers** get View log and Dismiss.
- **Kept as they are:** the diff's trailing empty line and ⌘A.
- **Checks:** lint, `tsc`, the changed unit tests (form-footer, settings-file, instance-general: 29 passed) and the build passed.
- **Retaken shots:** `01-settings-tab.png` (no footers on a clean tab), `01c-settings-tab-after-failure.png` and `08-developer-masked.png` (View log open), taken by sizing the viewport to the page. A full-page capture had caught CodeMirror re-measuring.
