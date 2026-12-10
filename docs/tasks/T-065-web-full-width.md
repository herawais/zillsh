---
id: T-065
title: Every page at full width, forms as two-column sections
area: web
status: done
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

**Built** (in `apps/web/`, plus the one-line note in the M7 spec):

- **The kit** (`src/components/kit/`):
  - **`FormSection`** is the two-column section.
    - It renders a region named by its title (`data-form-section`), holding a grid with `lg:@3xl:grid-cols-3`. The title and description sit in the left column (`data-form-section-heading`). The fields sit in a card panel across the other two (`data-form-panel`, `lg:@3xl:col-span-2`). Below `lg` the panel goes under the title.
    - The section is an `@container`, so the grid also needs the section itself to be at least 768px wide. In a narrow column, such as the invite page's 512px, it stacks even from `lg`.
    - A section draws a rule (`border-t pt-6`) when another section comes before it in the same parent, or when it opens a form that follows a section (the instance Settings tab, Add server). The first section never has one, and nor does any alert or text before it.
  - **`SectionColumns`** is the layout `FormSection` and `DangerZone` share. It is for the kit only.
  - **`DangerZone`** is `SectionColumns` with a red "Danger zone" title and a red-bordered panel, always after a rule. It keeps `data-danger-zone` and its "Danger zone" region.
  - **`FormFooter`** is `w-full justify-end`. "Unsaved changes" grows on the left, and Cancel and Save sit at the right edge.
  - **`PageSkeleton` and `SectionSkeleton`** are `w-full`, without a max width.
  - **Unit tests:**
    - `form-section.test.tsx`, 3 new tests: the region; the grid, columns and panel, with no `max-w`; the rule's selectors, checked against a section after a section, a form's first section after a section, and a first section after an alert.
    - `danger-zone.test.tsx`: the same columns as `FormSection`, the red title, the red-bordered panel and the rule.
    - `form-footer.test.tsx`: full width, buttons at the right edge.
    - `page-skeleton.test.tsx`: both skeletons are full width.
- **Every form and settings page:**
  - All 11 `max-w-[720px]` are gone: team General, Backup storage and Notifications (and their read-only views), New team, Add server, New project and its "Connect" step, its "A server first" view, project Settings, and the instance Settings tab.
  - **On a server**, the "Connection" card and `ConnectServer`'s two cards ("Check the connection", "Trust and bootstrap") became `FormSection`s. Add server's later steps and the server page's settings now read like the other settings pages.
  - **Unchanged:** a server's Facts, metrics, latest run and runs (data, not settings), and what every form contains.
- **What still has a max width:**
  - inside `main`, only text cut short with an ellipsis: the commit message in `builds-list.tsx` (`max-w-96 truncate`) and the Mail tab's cells
  - outside it, the auth layout (`max-w-lg`), the login and setup cards, dialogs, the bell's popover, and the team switcher's button
- **The rule in writing:**
  - `apps/web/AGENTS.md`'s Templates line no longer mentions a column width. New bullets cover the full-width rule (1240px, the exceptions) and the two-column sections (rule between sections, two-up fields, footer, danger zone). The intro says what `layout.spec.ts` checks.
  - The M7 spec's "Forms" has a first line saying decision 0004, point 13, replaced "one column at most 720px wide".
- **`e2e/layout.spec.ts`:**
  - It also walks New team, Add server and New project, and the empty team's New project ("A server first").
  - On every page it walks, at 1440×900:
    - nothing in `main` has a computed `max-width` below the content width; dialogs, menus, listboxes, tooltips, popovers and ellipsis text are exempt
    - every section has its title beside its panel
    - it saves a full-page screenshot to `test-results/layout/<page>-1440.png`
  - At 1440, 1280 and 1920:
    - every section panel, list card, toolbar and form footer ends at the page header's right edge, which ends at the user menu's
    - everything but a panel starts at the Zillsh mark's left edge
  - At 768: every section stacks (its panel under its title, across the section's width), and the page doesn't scroll sideways. A failure names the elements past the edge.
  - Its timeout is now 30 minutes, for about 31 pages.

**Decisions taken here** (nothing from open.md applied):

- **`lg:@3xl:` rather than plain `lg:`.** It follows the spec's `lg` breakpoint, and stops a section in a narrow column (the invite page) from splitting into a 170px title and a 330px panel.
- **A rule between sections, no rule under the tabs or the page header.** The rule comes from the section's place among its siblings, so no page needs a class of its own.
- **Sections without a description keep none** (Team, Connection, Danger zone). Adding copy would change what the forms contain.
- **Ellipsis text may keep a max width.** That limits a table cell's text, not the page's width. The written rule and the test both say so.

**Verified** (in this worktree's own Compose project `t-065`, ports 3100/3101; `pnpm install` ran first, with no lockfile change):

- **Criterion 1: pass.** At 11:44, `grep -rn 'max-w-\[720px\]\|720px' apps/web/src apps/web/AGENTS.md` printed nothing (exit 1).
- **Criterion 2: pass.** From 11:44 to 11:45, in one `dc run --rm dev` in `apps/web`:
  - `pnpm lint`: clean
  - `next typegen`, then `tsc --noEmit`: clean
  - `pnpm test`: 53 files, 208 tests passed
  - `pnpm build`: compiled, every route listed
- **Criterion 3: pass.**
  - **Stack:** fresh, as the brief says: `dc down -v`, `up -d --wait postgres redis testserver s3`, `up -d api web`, then the health wait, from 11:45:47 to 11:46:00.
  - **Run:** `npx playwright test --project=layout`, from 11:46:09 to 12:10:15: 45 passed (24.1m). The layout project's dependency chain is every project (setup, chromium, deploy, monitor, devtools, instance, stages, backups, pipeline, settings, then layout), so this was its one run.
  - `layout.spec.ts` passed with every new check, on all 31 pages.
- **Criterion 4: pass, the regression is caught.**
  - **The change:** `max-w-[720px]` back on team General's wrapper, `<div className="flex max-w-[720px] flex-col gap-5">`.
  - **The run:** `npx playwright test --project=layout --no-deps` on the same stack, from 12:10:49 to 12:11:21: 1 failed. All 31 pages were walked, and all 16 soft failures are on "Team settings: General":
    - at 1440px, `nothing in main narrower than the content width`, receiving `"<div> flex max-w-[720px] flex-col gap-5: max-width 720px"`
    - at 1440px, `the "Team" / "Domain and certificates" / "Danger zone" section has its title beside its panel`, 3 failures: in a 720px column the sections stack
    - at 1440px, 1280px and 1920px, `the "Team" section's panel` / `"Domain and certificates" section's panel` / `form footer` / `"Danger zone" section's panel ends at the page header's right edge`, 12 failures
  - **The log:** saved as `test-results/T-065/layout-regression.log`.
  - **Reverted** with `git checkout`. The same `--no-deps` run, from 12:11:49 to 12:12:20, passed: 1 passed (28.5s).
- **Criterion 5: done.** The screenshots are from the passing full run, at 1440×900, full page. They are copied to the worktree's git-ignored `test-results/T-065/layout/` (the root `.gitignore` ignores `/test-results/`):
  - team General: `test-results/T-065/layout/team-settings-general-1440.png`
  - Add server: `test-results/T-065/layout/add-server-1440.png`
  - Backup storage: `test-results/T-065/layout/team-settings-backup-storage-1440.png`
  - instance Settings tab: `test-results/T-065/layout/instance-settings-1440.png`
  - the 27 other walked pages are beside them, the Overview shots in `test-results/T-065/overview/`

**For T-069 and T-070, using the new `FormSection`:**

- **Nothing narrows a page.** Put sections, footers and anything else straight into the page, the tab or the form. `layout.spec.ts` fails on any `max-width` below the content width inside `main`, and on any panel, list card or footer that stops short of the page header's right edge.
- **One form, then its sections, then one `FormFooter`.** The footer is a direct child of the form, after the last section, not inside a panel. Alerts about the whole form go before the first section; they don't break the rules between sections. Two forms on one page (as in today's Settings tab) each end with their own footer. A form that follows a section gets the rule above its first section by itself.
- **The panel is a `flex flex-col gap-[18px]` card**, about 770px wide at 1440:
  - fields fill it
  - a button needs `self-start`, or it stretches
  - two fields to a row is `grid gap-[18px] sm:grid-cols-2`, as Backup storage does
  - a description is one or two lines in the left column; longer help goes in the panel
- **`DangerZone` goes last,** outside the form, as the record's last section.
- **The editors.** An editor (odoo.conf, requirements.txt) can live in a section's panel. If it needs the whole width, put it as its own block beside the sections, spanning the content width.
- **Measured attributes.** `layout.spec.ts` reads `data-form-section`, `data-form-section-heading` and `data-form-panel`. A replacement page keeps them by using `FormSection` and `DangerZone`; don't rebuild the layout by hand.
- **The layout walk** finds the instance through the project page's pipeline (`a[href*="/instances/"]`), and the project from the Projects list. When T-069 removes projects, `layout.spec.ts`'s walk needs the instance found another way, and the project entries dropped.
- **`/teams/new` in the walk.** The walk now also checks `/teams/new`, besides creating "Untouched" there.

**Not done:** nothing is skipped. The stack is left running for the coordinator; `dc down -v` was not run at the end.
