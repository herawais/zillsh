# 0007: A compact dashboard

Date: 2026-12-11

## Context

On 2026-12-11 the owner asked for the dashboard to be compact, like Linear. Today it's generous:
- 14px text, 26px bold titles, about 48px rows and 36px buttons
- every list and form section in a white card
- a 56px top header, with content centered at 1,240px

Zillsh's users are Odoo developers and devops engineers, who come to see what's running, updating or broken, and act on it. The design is in [the M15 spec](../superpowers/specs/2026-12-11-compact-dashboard-design.md), approved by the owner on 2026-12-11 after a builder check.

## Decision

The owner's answers are marked (owner). The rest are the coordinator's calls, listed in the spec.

1. **A left sidebar replaces the top header (owner).**
   - It holds the team switcher, search, the sections with their counts, Settings, the bell and the user menu.
   - It collapses to icons, and hides below 1024px.
   - Each page starts with a 44px bar holding its breadcrumb and actions.
   - Content spans the window beside the sidebar.
2. **Dense and calmer (owner):**
   - 13px text, 36px rows and 28px buttons
   - hairline rows instead of boxed cards, and form fields on the page instead of in panels
   - quiet neutral surfaces and 6 to 8px corners
   - indigo as the one accent, used sparingly
   - Inter stays, and the status and chart colors don't change
3. **⌘K and shortcuts, in this milestone (owner).** The command menu jumps to pages, instances, servers and teams, and runs the current page's actions. Shortcuts: `G` then a section's letter, `C`, `/`, `[` and `?`.
4. **Instances open as a list by default (owner),** with the cards one click away. This reverses M12's cards default, which came from the owner's reference.
5. **A status is a glyph and its word,** with no tinted pill. Each word keeps today's color, and each kind of status has its own shape.
6. **A top bar comes back, beside the sidebar (owner, after using T-076's dashboard).** It holds the search in the middle and, at the right, Live, the bell and the profile menu. Each page keeps its own page bar under it. See the spec's amendment.

## Consequences

- **Decision 0004 is amended:**
  - Point 13: content spans the window beside the sidebar, and form fields sit on the page, not in a panel.
  - Point 14: a stat strip replaces the stat tiles.
- **The M7 header rules become sidebar and page bar rules,** checked by `e2e/layout.spec.ts`.
- **`PageHeader` gives way to the page bar,** and every page changes at once through the kit.
- **No API change.** ⌘K searches with today's list endpoints.
- **Every screenshot of the dashboard is outdated,** including those in the README, if any.
- **New work, milestone M15** (see the roadmap and [tasks](../tasks/README.md)):
  - T-076 (web): the compact design
  - T-077 (web): ⌘K and shortcuts
  - T-078 (web): the top bar
