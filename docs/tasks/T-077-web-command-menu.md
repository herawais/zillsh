---
id: T-077
title: ⌘K and keyboard shortcuts
area: web
status: ready
depends_on: [T-076]
---

# T-077: ⌘K and keyboard shortcuts

## Goal

From anywhere in the dashboard, ⌘K jumps to a page, an instance, a server or a team, and runs the current page's actions. A few shortcuts move between sections and create. M15 ends here.

## Context

- [Decision 0007](../decisions/0007-compact-dashboard.md) and the M15 spec's "⌘K and shortcuts" section, [`docs/superpowers/specs/2026-12-11-compact-dashboard-design.md`](../superpowers/specs/2026-12-11-compact-dashboard-design.md). Build it exactly as written.
- T-076's sidebar search field, which opens the menu from now on, and its Notes.
- The instance and server pages' actions: `components/instance-record.tsx`, `components/update-now.tsx`, and `components/server-view.tsx`.
  - Each command runs exactly what its button runs, confirmations included.
  - Prefer sharing the button's handler over copying it.
- `lib/roles.ts`: what each role may do.
- The list endpoints' `q` parameter in `docs/api/openapi.json`.
- The web shell (`components/instance-shell.tsx`) and the code editor (`components/kit/code-editor.tsx`): Ctrl+K and single-key shortcuts give way to them.

## Deliverables

1. **The command menu:**
   - ⌘K, Ctrl+K and the sidebar's search field open it
   - groups in the spec's order: Actions, Go to, Instances, Servers, Teams
   - searching with a 150ms debounce
   - each result's status glyph
   - arrow keys, Enter and Esc
   - actions and pages filtered by role
2. **Shortcuts:**
   - `G` then `O`, `I`, `S`, `A` or `T`
   - `C` on a list
   - `?` shows them all in a dialog
   - menus and the command menu show each action's hint
   - none fire while typing in a field, the web shell or a code editor
3. **`apps/web/AGENTS.md`:** how to add a command and a shortcut.
4. **One browser spec:**
   - open ⌘K and jump to a server by name
   - go to Instances with `G` then `I`
   - from an instance's page, run an action that opens its dialog, such as Copy database from…, then cancel it

   It runs in its own project, after `instances`.

## Acceptance criteria

1. **Unit tests:**
   - the menu's groups and order
   - the role filter
   - keyboard handling
   - shortcuts not firing in fields, the shell or an editor
   - the debounce
2. Lint, `tsc`, the unit tests and the build pass.
3. **The new browser spec passes,** with `setup` and the projects it depends on, on a fresh stack. T-076's run was the milestone's full suite, so no full suite here.
4. **T-076's screenshots taken again,** plus the command menu open, in light and dark.

## Out of scope

- Any API change. If one seems needed, describe it in Notes and stop.
- Commands that don't exist as buttons today.

## Notes
