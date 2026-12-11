---
id: T-078
title: A top bar with search, the bell and the profile menu
area: web
status: in_progress
depends_on: [T-077]
---

# T-078: A top bar with search, the bell and the profile menu

## Goal

A 44px top bar beside the sidebar holds the search in the middle and, at the right, Live, the bell and the profile menu, as the old header did. Each page keeps its page bar under it. The owner asked for it after using T-076's dashboard. M15 ends here.

## Context

- The M15 spec's "Amendment, 2026-12-11: a top bar", in [`docs/superpowers/specs/2026-12-11-compact-dashboard-design.md`](../superpowers/specs/2026-12-11-compact-dashboard-design.md). Build it exactly as written.
- [Decision 0007](../decisions/0007-compact-dashboard.md), point 6.
- T-076's and T-077's Notes:
  - the shell in `components/kit/shell.tsx`
  - the sidebar in `components/app-sidebar.tsx`
  - the page bar
  - the command menu, which the search field opens
- `e2e/layout.spec.ts`, `e2e/shell.spec.ts`, `e2e/command-menu.spec.ts` and `e2e/pages.ts`.

## Deliverables

1. **The top bar:**
   - the search field centered, opening the command menu, and an icon button below 768px
   - at the right: Live, the bell and the profile avatar with today's user menu
   - below 1024px, the menu button at its start
2. **The sidebar** without its search field, Live, bell or user menu. Its foot keeps Settings and the collapse button.
3. **The page bar** under the top bar, both sticky. It loses its menu button.
4. **`apps/web/AGENTS.md`:** Page layout and the map updated.
5. **Browser tests:** `layout.spec.ts` checks the amendment's rules. The specs that find the bell, the user menu or the search in the sidebar are updated.

## Acceptance criteria

1. **Unit tests** for the top bar, and for the sidebar without what moved.
2. Lint, `tsc`, the unit tests and the build pass.
3. **On a fresh stack:** `layout.spec.ts`, `shell.spec.ts`, `command-menu.spec.ts` and `live.spec.ts` pass, with `setup` and the projects they depend on. Then fix what fails and rerun only that. No full suite: T-076's run was the milestone's.
4. **The screenshots taken again,** light and dark at 1440 and the Instances list at 768, saved under `apps/web/test-results/T-078/`. The coordinator reviews them.

## Out of scope

- Any API change, and any change to the page bar's content or the command menu.

## Notes
