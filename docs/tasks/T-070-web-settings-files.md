---
id: T-070
title: The instance's Settings tab with odoo.conf and requirements.txt editors
area: web
status: todo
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
