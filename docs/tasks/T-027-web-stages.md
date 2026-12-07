---
id: T-027
title: Stages in the dashboard
area: web
status: todo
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
