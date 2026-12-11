# M15: A compact dashboard: design

Status: approved by the owner on 2026-12-11, after a builder check. Decision: [0007](../../decisions/0007-compact-dashboard.md).

**This text is the design.** There are no mockups beyond the sketches here. Build what it says. For anything it doesn't say, follow the kit and `apps/web/AGENTS.md`. When you need a choice this text doesn't make, and a user would notice it, stop and ask the coordinator.

## Why

- **The owner wants the dashboard compact, like Linear (2026-12-11).** Today it's generous:
  - 14px body text, 26px bold page titles, about 48px list rows and 36px buttons
  - every list and form section boxed in a white card on a grey page
  - a 56px top header, with content centered at 1,240px
- **Zillsh's users are Odoo developers and devops engineers.** They come to see what's running, updating or broken, then act. More rows on screen, fewer clicks and the keyboard serve that job.

**Success looks like this:**
- a 1440×900 window shows about 20 instances in the list without scrolling
- any instance is two keystrokes away with ⌘K
- the same things stay in the same places

## Goals, non-goals, anti-goals

**Goals**
- A left sidebar replaces the top header.
- Dense type and controls throughout: 13px text, 36px rows, 28px buttons.
- Calmer surfaces: hairline rows instead of boxed cards, quiet neutrals, one accent used sparingly.
- One consistent set of status glyphs.
- ⌘K to jump anywhere and run common actions, plus a few shortcuts.

**Non-goals**
- No new features, API changes or new data. Every page shows what it shows today.
- No new typeface. Inter stays, with JetBrains Mono for code and commits.
- No change to the status colors, validated in M7, or to the chart palette.

**Anti-goals (what would make this a failure even if it works)**
- **A copy of Linear's brand:** its name, logo, colors or illustrations. Zillsh borrows the density and structure, not the identity.
- **Too dense to read:** text under 12px for anything but 11px tags, or click targets under 24px.
- **Status shown by color alone,** anywhere.
- **Pages that drift apart:** something built by hand in one page instead of in the kit.

## The owner's answers (2026-12-11)

1. **A left sidebar,** collapsible, holding the team switcher and the sections. Each page gets a slim bar with its breadcrumb and actions, and content uses the whole width beside the sidebar.
2. **Dense and calmer:**
   - 13px text, 32 to 36px rows, 28px buttons
   - hairline rows instead of boxed cards
   - quiet neutral surfaces and 6px corners
   - indigo as the one accent, used sparingly
   - Inter stays
3. **⌘K and shortcuts now.**
4. **Instances open as a list by default,** with the cards one click away (asked after the builder check, since M12's cards came from the owner's reference).

## Approaches

| Approach | Trade-off | Chosen |
|---|---|---|
| **Tokens and kit first, then a sweep.** Change the theme tokens, the shadcn components and the kit, then build the new shell. Pages compose the kit, so most change at once. Then sweep every page for what's left | Consistent by construction. One place to tune later | **Yes** (coordinator's call) |
| Page by page | Each page tuned on its own, but they drift apart, against the owner's "same thing, same place" rule | No |
| Adopt a different component library | A large rewrite for no gain over shadcn/ui with Base UI | No |

## Tokens

### Color

The light theme, with its dark pair. Names are the roles; the CSS variables keep their shadcn names (`--background`, `--card`, …) where one exists.

| Role | Light | Dark | Used for |
|---|---|---|---|
| Paper | `#FFFFFF` | `#111318` | The content area, dialogs, menus |
| Rail | `#F5F6F8` | `#0C0E12` | The sidebar, list headers, code blocks |
| Line | `#E6E8EC` | `rgb(255 255 255 / 7%)` | Every hairline: rows, sections, the sidebar's edge |
| Ink | `#171A21` | `#E8EAEE` | Text |
| Ink 2 | `#5B6170` | `#9BA1AD` | Secondary text, column headers, labels |
| Ink 3 | `#8C92A0` | `#6B717D` | Placeholders, disabled, tertiary meta |
| Hover | `#F0F1F4` | `#1A1D24` | Row and item hover |
| Indigo | `#4338CA` | `#8B93F8` | The primary button, focus rings, the selected item's marker, links |
| Selected | `#EEF0FF` | `#1E2140` | A selected row or nav item |

- **Indigo appears only:**
  - on the one primary button of a page or dialog
  - on focus rings
  - on the selected nav item's marker
  - on links in text

  Never on headings, icons or decoration.
- **Text on Paper and on Rail:** Ink 2 meets 4.5:1. Ink 3 is for placeholders and disabled text only. Check both in both themes.
- **Status and tag colors stay exactly as they are in `globals.css`.**

### Type

Inter, with tabular numbers wherever numbers line up (lists, stats, sizes, times).

| Step | Size / line | Weight | Used for |
|---|---|---|---|
| Tag | 11 / 16 | 500 | Pills and tags (Production, Enterprise), keyboard hints |
| Small | 12 / 16 | 400–500 | Column headers, labels, secondary meta, help text |
| Base | 13 / 20 | 400 | Body, rows, fields, buttons (500) |
| Emphasis | 14 / 20 | 500–600 | The page bar's title, dialog titles, section titles |
| Title | 20 / 28 | 600, −0.01em | A record's name on its page (an instance, a server) |
| Stat | 22 / 28 | 600, tabular | The Overview's numbers |

- **No 700 weight, and no all-caps labels.**
- **Code, commits and logs** use JetBrains Mono at 12 / 18.

### Size and space

- **Spacing** steps in 4px: 4, 8, 12, 16, 24.
  - Content sits 24px in from the content area's edges, or 16px below 768px (see the shell).
- **Controls:**
  - buttons are 28px (`h-7`), small ones 24px
  - form inputs and selects are 32px
  - toolbar inputs are 28px
- **Rows and bars:**
  - list rows are 36px, list headers 32px
  - the page bar is 44px, and tabs are 32px
- **Corners:**
  - 6px on controls, tags and pills
  - 8px on menus, popovers, dialogs and panels
  - none on lists, which run edge to edge in the content area
- **Shadows:** none, except one soft shadow on menus, popovers and dialogs.
- **Click targets:** at least 24×24px.

## Status

- **A status is a glyph and a plain word,** such as "● Running", with no tinted pill. This applies in lists, the record header, the Overview and ⌘K. Tags (Production, Enterprise) keep their tinted pills (see the kit).
- **Each word keeps today's color,** from `toneOf` in `apps/web/src/components/kit/status-pill.tsx`. Only the shapes are new, and they differ, so a status never depends on color:

| Words (today's tone) | Glyph, 14px |
|---|---|
| Running, Ready, Succeeded, Applied (good) | Filled circle |
| Creating, Updating, Bootstrapping, Removing, Restoring, Backing up, In progress, Applying (warning) | A ring with a quarter arc that turns, one turn per 1.2s |
| Queued (warning) | Dotted ring |
| Failed, Unreachable, Update failed, Instance failed, Bootstrap failed (critical) | Circle with a cross, or with an exclamation mark for Unreachable |
| Backup overdue, Disk over 90 %, Memory over 90 % (warning) | Triangle with an exclamation mark |
| New, and any word not listed (neutral) | Hollow circle |

- **`StatusPill` keeps its name and its props** (the word to show) and renders the glyph and word. `StatusGlyph` is the glyph alone, with the word as its accessible name and tooltip, for narrow places: the sidebar's counts and ⌘K's results.
- **The turning arc is the dashboard's one decorative motion,** besides the Live dot. With `prefers-reduced-motion`, it stands still.

## The shell

```
┌──────────────┬─────────────────────────────────────────────────────────┐
│ [Z] Musa   ▾ │ Instances                       [⊞ ≡]  [New instance] ⋯ │  page bar, 44px
│ ⌕ Search  ⌘K ├─────────────────────────────────────────────────────────┤
│              │ ⌕ Search instances   Status ▾                   42 of 42│  toolbar, 40px
│ ▦ Overview   ├─────────────────────────────────────────────────────────┤
│ ◫ Instances 42│ Name        Status      Version  Server      Updated     │  header, 32px
│ ▤ Servers  3 │ shop        ● Running   17.0     prod-eu-1   2 min ago   │  rows, 36px
│ ≋ Activity   │ staging     ◔ Updating  17.0     prod-eu-1   now         │
│              │ crm         ⊗ Failed    16.0     web-1       1 h ago     │
│              │ test        ○ Stopped   18.0     web-1       3 d ago     │
│              │                                                         │
│ ⚙ Settings   │                                                         │
│ ● Live  🔔 (M)│                                                         │
└──────────────┴─────────────────────────────────────────────────────────┘
   224px             content: the rest of the window, 24px side padding
```

The sketch shows fewer columns than the real list. Every list keeps today's columns and filters.

- **The content area** runs from the sidebar's edge to the window's edge, with no padding of its own.
  - Every band in it spans that full width, with its Lines edge to edge: the page bar, record header, toolbar, list, form sections and footer.
  - Each band insets its content 24px, or 16px below 768px.
  - So the crumb, a list's first column and a form's section titles share one left line, and the last action ends 24px from the window's edge.

- **The sidebar,** 224px wide, Rail colored, with a Line edge, sticky and full height. Top to bottom:
  - **The team switcher:** the Zillsh mark (today's indigo Z, at 20px) and the team's name, opening today's switcher menu. Teams have no mark of their own. Outside a team it reads "Zillsh".
  - **Search:** a 28px field reading "Search or jump to…" with a `⌘K` hint. It opens the command menu.
  - **The sections,** each a 28px item with an icon:
    - Overview
    - Instances, with the team's count
    - Servers, with the count, and a failed or unreachable glyph when any is
    - Activity
  - **At the bottom:** Settings, then a row with the Live indicator, the notification bell and the user menu.
- **The selected section** has the Selected surface, Ink text and a 2px indigo marker at its left edge. The rest use Ink 2, and Ink on hover.
- **Collapsing:** the sidebar collapses to 48px, icons only with tooltips, with `[` or a button at its foot. The state is kept in a cookie, as the last team is. Below 1024px it's hidden, and a menu button at the start of the page bar opens it as a sheet.
- **Pages outside a team** (the teams list, New team) use the same shell, with the team switcher and no team sections.
- **`/login`, `/setup` and `/invite/…`** keep their narrow centered layout, restyled with the tokens.

## The page bar and record header

- **Every page starts with the page bar,** 44px, sticky, Paper colored, with a Line under it.
  - **On the left:** the breadcrumb, without the team, which the sidebar shows. The last crumb is the page's title at Emphasis; the ones before it are Ink 2 links. For example "Instances", or "Instances / shop".
  - **On the right:** secondary actions, then the one primary action, then "⋯", all 28px.
- **List pages have no other title.** The bar's crumb is the title, then the toolbar, then the list.
  - Today's description lines under list titles go: the sidebar and the toolbar carry the counts.
  - So does the Overview's line of counts: the stat strip shows them.
- **Form pages** (New team, New instance, Add server) start with a short intro under the bar: a Title, then one line in Small, Ink 2. They keep today's text, such as "Create your first team".
- **Team settings** has the crumb "Settings" in the bar, then its tabs, and no other title.
- **Record pages** (an instance, a server) add a record header under the bar:
  - the name at Title, with its pills
  - a properties line in Small, Ink 2: each property an icon and a value, such as version, server, host name and Production, spaced 16px apart. No middle dots.
  - then the tabs: 32px, Base weight 500, with a 2px Ink underline on the current one
  - The record header scrolls away. The page bar stays.
- **This replaces today's `PageHeader`.**
  - Its exactly-one-per-page rule becomes exactly one page bar per page.
  - Its primary action moves into the bar.
  - Its left edge and its last action line up with the content's 24px padding.

## The kit

- **Lists (`DataList`)** run edge to edge in the content area, with no outer box, and inset their first and last cells 24px:
  - a 32px header on Rail, Small, Ink 2
  - 36px rows with a Line between them, and Hover on hover
  - a row's own "⋯" shows on hover and on keyboard focus
  - empty, loading and error states are a centered 120px block inside the list, with one line of text and its action, if any
- **The toolbar (`ListToolbar`):**
  - 40px, with a 28px search field first, then filters as 28px menus, then the count or pager at the right end
  - "/" still focuses the search
- **Cards (`CardGrid`)** stay for the Instances "cards" view and the Overview's production cards. Each card is Paper with a Line border, an 8px corner, 12px padding and no shadow.
- **Forms (`FormSection`)** keep their two columns from `lg`:
  - the title (Emphasis) and its description (Small, Ink 2) take the left third
  - the fields take the right two thirds, **without a boxed panel**
  - sections are separated by a Line, with 24px above and below
  - labels are Small 500 above their 32px fields; help and errors are Small below
  - the `FormFooter` is a 44px bar at the bottom of the content, sticky while its form has changes, with its buttons at the right
- **The `DangerZone`** stays the last section. Its panel keeps a critical-colored border, its one box, since the box carries meaning there.
- **The Overview:**
  - **Stat tiles become one stat strip:** the five numbers side by side, separated by Lines, with no cards. Each shows a Stat value, a Small label under it, then today's note line, such as "of 4 running, 1 failed", in Small. Their links stay, and so do the note lines' bad-state colors.
  - **Chart and list panels** are Line-bordered regions with an 8px corner and a 14px title.
  - **Needs attention and Recent activity** are lists of 36px rows.
- **Dialogs:**
  - 8px corners and 16px padding
  - the title at Emphasis
  - the footer is right-aligned 28px buttons
- **Menus:** 28px items, Base, with an icon and an optional shortcut hint.
- **Pills and tags:** 20px tall, 11px text, 6px corners, today's tinted surfaces.
- **Toasts:** compact, 13px, bottom right.

## Pages

Every page keeps its content and behavior. Notable changes:

- **Instances:**
  - **The list is the default view.** Cards become the option, and `?view=cards` replaces `?view=list`.
  - **The toggle** is a 28px two-icon switch in the page bar.
  - **The last choice is kept in a cookie,** as the sidebar's state is. A `?view=` in the URL wins over it.
  - **Specs that open shop by its card or expect `?view=list`** change with it, such as `instance.spec.ts` and `instances.spec.ts`.
- **An instance's tabs** (Overview, Repositories, Updates, Logs, Mail, Shell, Metrics, Backups, Settings, each shown as today's rules allow) keep their order, under the record header. Logs and Shell fill the content height under the tabs.
- **An update's page:** its commits are 36px rows. The log fills the remaining height in Mono 12.
- **Servers and a server's page:** the same patterns as instances. A server's runs are a list.
- **Settings (the team's):** its tabs (General, Members, Backup storage, Notifications) sit under the page bar like a record's tabs.
- **The teams list, New team, New instance and Add server:** same shell, same kit.

## ⌘K and shortcuts

- **⌘K opens the command menu from anywhere in the app.** Ctrl+K does too, except while the web shell or a code editor has focus: there it goes to them, as a terminal's Ctrl+K should.
  - a 640px dialog anchored 20% from the top, with a search field and grouped results
  - arrow keys move, Enter runs, Esc closes
- **Groups, in this order:**
  1. **Actions:** the current page's actions the user's role allows. For example, on an instance, Update now, Back up now, Restart, Open shell and Copy database from…; on a server, its bootstrap action. Each runs exactly what its button runs, confirmations included.
  2. **Go to:** the team's pages (Overview, Instances, Servers, Activity, Settings and its tabs), and New instance and Add server for those allowed.
  3. **Instances:** matches from the API's instance list search, at most 8, each with its status glyph, version and server.
  4. **Servers:** matches from the server list search, at most 5.
  5. **Teams:** switch to another of the user's teams.
- **Searching uses today's list endpoints and their `q` parameter.** No API change. Results come back within a short debounce, 150ms.
- **Shortcuts,** never while typing in a field, the web shell or a code editor:
  - `G` then `O` / `I` / `S` / `A` / `T`: go to Overview, Instances, Servers, Activity, Settings
  - `C`: create on the current list (New instance, or Add server)
  - `/`: focus the list's search
  - `[`: collapse or expand the sidebar
  - `?`: show every shortcut in a dialog
- **Menus and the command menu** show an action's shortcut as a Tag-sized hint.

## Rules that change

- **Decision 0004 is amended:**
  - **Point 13 (full width):** content spans the window beside the sidebar, with each band's content inset 24px, instead of the 1,240px header width. Lists, toolbars, forms and footers still span the content width. Nothing inside has a narrower `max-width`, except prose cut short with an ellipsis. Form fields sit on the page, not in a panel.
  - **Point 14 (the dashboard):** a stat strip replaces the stat tiles.
- **M7's header and "same place" rules carry over to the sidebar and the page bar.** `e2e/layout.spec.ts` checks the new positions:
  - the sidebar at the left
  - the page bar at the top of the content
  - its last action at the content's right padding
  - lists edge to edge
  - the full-width rule as amended
  - below 1024px, the sidebar hidden, and the page never scrolling sideways (a wide list scrolls inside itself, as today)
- **`apps/web/AGENTS.md`'s Page layout section** is rewritten to match (web area).

## Testing (lean mode)

- **T-076 (the compact design):**
  - **Unit tests** for the kit's changes and new parts: the shell, the page bar, `StatusGlyph` and the stat strip.
  - **`layout.spec.ts`,** updated to the new rules.
  - **The full browser suite, once, at the end, on a fresh stack.**
  - **While the suite's stack still has its data,** a screenshot of every page `layout.spec.ts` walks, in light and dark at 1440×900, and the Instances list at 768, saved under `test-results/T-076/`. The coordinator reviews them.
- **T-077 (⌘K and shortcuts):**
  - **Unit tests** for the command menu's groups, roles and keyboard handling, and for the shortcuts.
  - **One browser spec:** open ⌘K, jump to a server by name, go to Instances with `G I`, and run an action from it. It runs in its own project after `setup`, or after `instances` if it needs the deployed instance.
  - **No full suite:** T-076's run is the milestone's.

## Amendment, 2026-12-11: a top bar (owner)

After using T-076's dashboard, the owner asked for the top bar back. This amends "The shell" and "The page bar". Built in T-078.

**The owner's answers:**
1. **The top bar sits beside the sidebar.** The sidebar stays full height, with the team switcher at its top. The top bar starts at the sidebar's edge and spans the content area.
2. **Both bars stay.** The top bar is global. Under it, each page keeps its own page bar with the breadcrumb and the actions, unchanged.

```
┌────────────┬──────────────────────────────────────────────────────────┐
│ [Z] Ops  ▾ │            [⌕ Search or jump to…        ⌘K]    ● Live 🔔 (A)│  top bar, 44px
│            ├──────────────────────────────────────────────────────────┤
│ Overview   │ Instances                                 [New instance] │  page bar, 44px
│ Instances 1├──────────────────────────────────────────────────────────┤
│ Servers   2│ ⌕ Search instances   Status ▾                    1 of 1  │  toolbar
│ Activity   │ Name      Status      Version  Server                    │
│            │ shop      ● Running   17.0     build-server              │
│ Settings   │                                                          │
│ «          │                                                          │
└────────────┴──────────────────────────────────────────────────────────┘
```

**The top bar:**
- 44px tall, the same height as the sidebar's team switcher row, so the two read as one line. It's Paper colored, with a Line under it.
- **In the middle,** the search field, centered in the content area: 28px tall, up to 480px wide, reading "Search or jump to…" with its `⌘K` hint. It opens the command menu, as the sidebar's field did.
- **At the right,** 24px in from the window's edge: the Live indicator, the notification bell, then the profile avatar, which opens today's user menu.
- **The left is empty above 1024px.** Below 1024px it holds the menu button that opens the sidebar sheet, which moves here from the page bar.
- **Below 768px,** the search field shrinks to a 28px search icon button, still opening the command menu.

**What moves:**
- **The sidebar** loses its search field, and its foot row loses Live, the bell and the user menu. Its foot keeps Settings and the collapse button.
- **Sticky:** the top bar and the page bar both stick, the page bar just under the top bar. The record header still scrolls away.

**`layout.spec.ts`** checks:
- the top bar beside the sidebar, at the top of the content area
- the search field centered in it
- the avatar ending 24px from the window's edge
- the page bar directly under the top bar
- below 1024px, the menu button at the top bar's start

## Calls made after the builder check (coordinator's)

- Status is a glyph and a word, without a tinted pill; tags keep theirs.
- Every status keeps today's color. The glyphs above cover every word `status-pill.tsx` knows.
- Bands span the content area edge to edge, and their content is inset 24px.
- The sidebar shows from 1024px.
- The stat strip keeps the tiles' note lines.
- List pages drop their description lines. Form pages keep a short intro.
- The team switcher carries the Zillsh mark.
- Ctrl+K gives way to the web shell and the code editors.
- The sketch's filters and columns are illustrative: lists keep today's.
- Specs that depend on the Instances view change with it.

## Left to the builder

- Icons: lucide, as today; the exact icon per section and property.
- How the sidebar's counts are fetched: from data the page already has, or a light call. No new endpoint.
- The command menu's component: shadcn's `command` (cmdk) or the Base UI equivalent. Pin any new dependency.
- Exact hover and focus details, within the tokens.
