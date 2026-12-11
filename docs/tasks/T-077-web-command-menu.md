---
id: T-077
title: ⌘K and keyboard shortcuts
area: web
status: in_progress
depends_on: [T-076]
---

# T-077: ⌘K and keyboard shortcuts

## Goal

From anywhere in the dashboard, ⌘K jumps to a page, an instance, a server or a team, and runs the current page's actions. A few shortcuts move between sections and create. Four fixes from the coordinator's review of T-076's screenshots ride along. M15 ends here.

## Context

- T-076's screenshots, which the review fixes come from: `test-results/T-076/` in the main checkout, git-ignored.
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
5. **Fixes from the review of T-076's screenshots:**
   - **The Overview's bottom row:** "Needs attention" and "Recent activity" take equal widths and size to their content. An empty "Needs attention" is one row, "Nothing needs attention", not a tall empty panel.
   - **Activity rows,** on the Overview and in an instance's Activity column, cut the message too early, because the actor and "5 minutes ago" take about 170px. Show only a short time on the right, such as "5 min". The actor and the full message go in the row's title.
   - **No list cell wraps.** At 768px the Instances list wraps "build-server" and "10 min ago, s3:7070" onto two lines, so rows grow past 36px. Cells stay on one line, and a wide list scrolls sideways inside itself. `layout.spec.ts` checks the row height at 768px too.
   - **The Instances list's CPU and RAM headers** sit over the numbers, and the bars have no header. Each header spans its whole meter, the bar and the number, and starts where the bar does.

## Acceptance criteria

1. **Unit tests:**
   - the menu's groups and order
   - the role filter
   - keyboard handling
   - shortcuts not firing in fields, the shell or an editor
   - the debounce
2. Lint, `tsc`, the unit tests and the build pass.
3. **The new browser spec passes,** with `setup` and the projects it depends on, on a fresh stack. T-076's run was the milestone's full suite, so no full suite here.
4. **T-076's screenshots taken again,** plus the command menu open, in light and dark. They show the four fixes.

## Out of scope

- Any API change. If one seems needed, describe it in Notes and stop.
- Commands that don't exist as buttons today.

## Notes
