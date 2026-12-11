---
id: T-076
title: A compact dashboard with a left sidebar
area: web
status: in_progress
depends_on: [T-075]
---

# T-076: A compact dashboard with a left sidebar

## Goal

The dashboard is compact and calm, like Linear:
- a left sidebar instead of the top header, and a slim page bar on every page
- 13px text, 36px rows and 28px buttons
- hairline lists instead of boxed cards
- a glyph and a word for every status
- Instances opening as a list

Every page keeps its content and behavior. M15's full browser suite runs here.

## Context

- [Decision 0007](../decisions/0007-compact-dashboard.md) and the M15 spec, [`docs/superpowers/specs/2026-12-11-compact-dashboard-design.md`](../superpowers/specs/2026-12-11-compact-dashboard-design.md).
  - Build it exactly as written, except "⌘K and shortcuts", which is T-077's.
  - The spec's search field in the sidebar is built here, but opens nothing until T-077.
- `apps/web/AGENTS.md`, especially Page layout and the kit's rules.
- `apps/web/src/app/globals.css`: the theme tokens.
- `apps/web/src/components/ui/`: shadcn/ui on Base UI.
- `apps/web/src/components/kit/`: every page composes it, so most of the change happens here.
- `apps/web/src/components/app-header.tsx` and the layouts under `apps/web/src/app/(app)/`.
- `apps/web/src/components/kit/status-pill.tsx`: every status word and its color.
- `apps/web/e2e/layout.spec.ts` and `e2e/helpers.ts`.
  - Helpers and specs find the sections by the `Main` navigation's link names. Keep the landmark and the names, or update every caller.
  - `instance.spec.ts` and `instances.spec.ts` depend on the Instances view.
- [Decision 0004](../decisions/0004-instances-first.md), points 13 and 14, which 0007 amends.

## Deliverables

1. **Tokens:** the spec's colors in both themes, the type scale, spacing, corners and shadows, set in `globals.css`. The shadcn components sized to match: buttons, inputs, selects, menus, dialogs, tabs, tooltips, toasts.
2. **Status:** `StatusPill` shows the glyph and the word. `StatusGlyph` shows the glyph alone, with the word as its name and tooltip. The turning arc stands still under reduced motion.
3. **The shell:**
   - **The sidebar:**
     - the team switcher with the Zillsh mark, search, and the sections with their counts
     - Settings, the Live indicator, the bell and the user menu
     - collapsing to 48px, kept in a cookie, with `[` and a button
     - below 1024px, hidden and opened as a sheet
   - **The same shell outside a team.**
   - **`/login`, `/setup` and `/invite/…`** restyled with the tokens.
4. **The page bar and record header** replace `PageHeader`:
   - one page bar per page, with the breadcrumb and the actions
   - the record header for instances and servers, with its properties line and tabs
   - a short intro on form pages
   - Team settings' tabs under the bar
5. **The kit:** as the spec describes it.
   - edge-to-edge `DataList` and `ListToolbar`
   - `CardGrid` cards with a border and no shadow
   - `FormSection` without its panel
   - a sticky `FormFooter` bar
   - the `DangerZone`, still in its box
   - the Overview's stat strip, its panels, and its two lists
   - dialogs, menus, pills and tags
6. **Every page swept:**
   - nothing laid out by hand where the kit has a part
   - list pages without their description lines
   - Instances as a list by default: `?view=cards` for cards, with the last choice kept in a cookie
7. **`apps/web/AGENTS.md`:** Page layout and the map rewritten to match.
8. **Browser tests:**
   - `layout.spec.ts` checks the spec's rules
   - the specs that depend on the Instances view or the header updated

## Acceptance criteria

1. **Unit tests** for what changed in the kit and for the new parts:
   - the sidebar, with its collapse and its counts
   - the page bar and the record header
   - `StatusGlyph`, and `StatusPill` for every word in `status-pill.tsx`
   - the stat strip
   - the Instances view default and its cookie
2. Lint, `tsc`, the unit tests and the build pass.
3. **Milestone end: the full browser suite, once, on a fresh stack.** Fix what fails and rerun only that, then the tests that didn't run. Put the times in the Notes.
4. **Screenshots,** taken while the suite's stack still has its data, saved under `test-results/T-076/`:
   - every page `layout.spec.ts` walks, in light and dark at 1440×900
   - the Instances list at 768px
   - a script or spec that takes them, so T-077 and later tasks can take them again

   List them in the Notes. The coordinator reviews them before merging.

## Out of scope

- ⌘K, the shortcuts other than `[` and `/`, and the shortcut dialog: T-077.
- Any API change, new feature or new data. If one seems needed, describe it in Notes and stop.
- A new typeface, and any change to the status or chart colors.

## Notes
