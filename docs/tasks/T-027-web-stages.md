---
id: T-027
title: Stages in the dashboard
area: web
status: done
depends_on: [T-023, T-025, T-026]
---

# T-027: Stages in the dashboard

## Goal

Branches show their stage, owners and admins change it, and production stands out and asks for care. Its Playwright test is the end-to-end check of M3.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-025's endpoint and rules

## Deliverables

- **On the project page,** branches are grouped by stage: production first, then staging, then development. Each shows its stage as a label with text, not only color.
- **Changing a stage:** a menu on each branch, offering what the user's role allows. Making a branch production, and removing the production branch, ask for confirmation by typing the branch's name.
- **The build page** says what happened to the database: fresh, kept or copied from production (from the build's log or result).

## Acceptance criteria

Playwright tests on a fresh stack prove each of these, and lint, unit tests and the build pass:

1. An owner makes `main` production and deploys it, creates a record in its Odoo (through the instance's login page or XML-RPC from the test), then makes `staging` a staging branch and deploys it: the staging instance holds the record and is neutralized.
2. An admin cannot make a branch production (the option is absent).
3. The production branch is listed first, with its label.

## Out of scope

Backups (M4).

## Notes

**Done.** Every criterion is proven by `e2e/stages.spec.ts` on a fresh stack. The whole suite passed: 24 tests in 13.7 minutes. Lint, the unit tests (58) and the build pass.

1. The owner opens main's menu and chooses "Make production". The dialog keeps its button disabled until `main` is typed. Main's deploy is `keep` (it had deployed as development), and the build page says "Kept". The test writes a partner through XML-RPC on `main-sample-addons.zill.test`. It then deploys `staging` (made with `sample-addons.sh branch staging`) as a development branch, makes it staging from the menu, and deploys it again. The build page says "Copied from production (main-sample-addons.zill.test), then neutralized". The staging instance holds the partner, and `database.is_neutralized` is `true` there but not in production.
2. An admin's menu on `staging` offers "Make development" and "Remove branch", nothing with "production". Main has no menu at all for an admin, only "Deploy".
3. With a development branch `feature` deployed beside them, the rows are main (labelled "Production"), staging ("Staging"), then feature ("Development"). Sorted by name, feature would come first.

Also checked by hand on that stack: the runs' stored results (`fresh`, `kept`, `fresh`, `copied`) match what the build pages showed, and a direct XML-RPC call agrees on both instances' `database.is_neutralized`.

After the suite passed, `next build`'s type check refused one line of `branch-menu.tsx`. The fix (c7bdf3d) splits one call into two with the same behaviour. Lint, the unit tests and the build passed after it; the end-to-end suite was not run again.

**Built:**

- **The project page** lists branches by stage, production first, then staging, then development, keeping the API's order within each stage. A Stage column shows a badge with an icon and the word. The production row has a tinted background.
- **A menu on each branch** (`branch-menu.tsx`) offers "Make production", "Make staging", "Make development" and "Remove branch", as far as the role allows (`settableStages` and `canRemoveBranch` in `lib/roles.ts`, mirroring T-025):
  - owners: everything;
  - admins: development and staging, and removal, never on or to production;
  - developers: no menu.
  
  A stage change says that it applies from the branch's next build. "Make production" is shown disabled, naming the current production branch, while the project has one.
- **Typed confirmation** (type the branch's name) for making a branch production, for changing the production branch to another stage, and for removing the production branch. Removing another branch asks once, without typing.
- **The build page** has a Database line: "Fresh", "Kept: …", "Copied from production (<host name>), then neutralized", or "Fresh, not copied: <reason>" when T-026 could not copy.
- **e2e helpers:** `newMember` (an admin or developer), `sampleAddons` (moved from `projects.spec.ts`) and `odoo(hostname, instanceId)`, a small XML-RPC client over `curl` with the right Host header. `apps/web/AGENTS.md` describes them.

**Choices made here:**

- **Leaving production also asks for the name.** The task asks for it on making and removing production. Turning production into development or staging is just as destructive, because the next build replaces its database.
- **The build's database outcome is read from its log,** because the API doesn't return the run's result. It follows the deploy's task names in Ansible's output: "Create the instance's database, empty" (changed, or skipped when the database is kept) and "Copy the database and files of instance <id>" (included). It also reads T-026's "building staging with a fresh database" line. That ties the page to task names in `infra/ansible`, which are not a contract.
- **The `stages` Playwright project runs last, after `devtools`.** It reuses `deploy`'s project and makes its main instance production, which would change the Mail and Shell tabs `devtools` checks. It deploys `staging` as development first, because a branch exists only once it has been built. The `feature` branch it deploys at the end is not awaited.

**Outside the web area:** nothing.

**Proposed follow-up (api):** add the deploy result's `database` (`fresh`, `kept`, `copied`), and the instance copied from, to `BuildDto`. The engine already stores it in `runs.result`. The build page would then stop parsing Ansible's output.
