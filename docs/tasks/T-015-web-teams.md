---
id: T-015
title: Teams, members and invites pages
area: web
status: todo
depends_on: [T-008, T-014]
---

# T-015: Teams, members and invites pages

## Goal

People create and switch teams, invite others with a link, and manage members' roles from the dashboard.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md)
- T-008's endpoints and role table
- [open.md](../decisions/open.md): decisions 5 (roles) and 16 (joining a team)

## Deliverables

- **Team pages live under `/teams/[teamId]/…`.** `/` goes to the user's first team, or to "Create your first team" when they have none.
- **A team switcher** at the top of the sidebar lists the user's teams and offers "Create team". The sidebar's Servers entry becomes a link within the current team, and Settings opens the team's settings. Projects stays a placeholder until M2.
- **Members page:** lists members with their roles; change role, remove and leave, offered according to the role table. The API stays the authority, and its errors are shown.
- **Invites:** choose a role, then see the link once with a copy button and its expiry. Pending invites are listed with "Revoke".
- **`/invite/[token]`:** shows the team and role. A logged-in user gets "Join". A logged-out visitor can create an account there or log in, then joins.
- **Team settings:** owners rename or delete the team, deletion after typing its name.

## Acceptance criteria

Playwright tests on a fresh stack prove each of these, and lint, unit tests and the build pass:

1. After setup, the owner is asked to create a team and lands on it.
2. The owner creates a developer invite. In a second browser context, a new person opens the link, creates an account and lands in the team as a developer.
3. The developer sees no invite or role controls.
4. The owner changes the developer to admin, and the change shows for both.
5. The only owner trying to leave sees the API's refusal.
6. A team ID the user does not belong to shows a not-found page.

## Out of scope

Servers (T-016).

## Notes
