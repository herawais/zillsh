---
id: T-065
title: Every page at full width, forms as two-column sections
area: web
status: todo
depends_on: [T-062]
---

# T-065: Every page at full width, forms as two-column sections

## Goal

Every page uses the full content width, as the Builds tab does. Forms and settings become two-column sections: title and description on the left third, fields in a panel on the right two-thirds. The written rule changes with the screens, and a test enforces it, so the narrow 720px column can't come back.

This is the owner's point 4. They asked for it several times, and earlier agents kept the old rule because the spec still said "one column at most 720px wide". Don't keep any part of that rule.

## Context

- [Decision 0004](../decisions/0004-instances-first.md), point 13.
- The M12 spec, [The full-width rule](../superpowers/specs/2026-12-10-instances-first-design.md#the-full-width-rule-t-065).
- `apps/web/AGENTS.md`, "Page layout".
- `apps/web/src/components/kit/`: `form-section.tsx`, `form-footer.tsx`, `danger-zone.tsx`, `page-skeleton.tsx`.
- Every `max-w-[720px]`. Today there are 11: `grep -rn 'max-w-\[720px\]' apps/web/src`.
- `e2e/layout.spec.ts`.
- The M7 spec, [2026-12-08-heroku-style-dashboard-design.md](../superpowers/specs/2026-12-08-heroku-style-dashboard-design.md), "Forms".

## Deliverables

1. **The kit:**
   - **`FormSection`** becomes the two-column section of the spec:
     - from `lg`: a three-column grid, with title and description on the left and the panel spanning the right two
     - stacked below `lg`
     - sections separated by a rule
   - **`DangerZone`** is a last section like the others, with a red-bordered panel.
   - **`FormFooter`** spans the content width, with its buttons at the right edge.
   - **`PageSkeleton`** is full width.
   - Each change gets its unit test.
2. **Every form and settings page** is laid out this way, with no narrow wrapper left:
   - team General, Members' forms, Backup storage, Notifications
   - Add server, New team, a server's settings
   - project Settings, New project, and the instance Settings tab, even though T-069 and T-070 replace them. They must pass the new layout test until then.
   - Remove all 11 `max-w-[720px]` and any other max width on page content. Only the auth layout (`/login`, `/setup`, `/invite/…`) and dialogs keep theirs.
3. **The rule in writing:**
   - **`apps/web/AGENTS.md`'s Templates line** describes the two-column sections and the full-width rule. It no longer mentions 720px.
   - **The M7 spec's "Forms"** gets a note that decision 0004 replaced its width rule.
4. **`e2e/layout.spec.ts` enforces it** on every page it walks, at a 1440×900 viewport:
   - the right edge of every `FormSection` panel, `DataList` card and `FormFooter` lines up with the page header's right edge, within 1 px
   - no element inside `main` has a computed `max-width` below the content width, except inside dialogs, menus and popovers
   - on narrower viewports (768 px), sections stack and nothing overflows horizontally

## Acceptance criteria

1. `grep -rn 'max-w-\[720px\]\|720px' apps/web/src apps/web/AGENTS.md` finds nothing.
2. Lint, `tsc`, the unit tests and the build pass.
3. **`layout.spec.ts` passes,** against a stack set up as the web brief describes. Run the `layout` project together with the projects it depends on, not the full suite.
4. **The test would catch a regression:** put `max-w-[720px]` back on one form temporarily, show that `layout.spec.ts` fails, and record the failure in your Notes. Then remove it again.
5. **Screenshots at 1440 px** of team General, Add server, Backup storage and the instance Settings tab, saved and named in the Notes.

## Out of scope

- The new instance pages and the file editors (T-069, T-070).
- The Overview dashboard (T-071).
- Changing what any form contains.

## Notes
