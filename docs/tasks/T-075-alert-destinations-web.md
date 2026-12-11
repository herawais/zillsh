---
id: T-075
title: The Notifications settings page lists destinations
area: web
status: todo
depends_on: [T-074]
---

# T-075: The Notifications settings page lists destinations

## Goal

On the team's Settings → Notifications page, owners add, edit, test and delete destinations. Admins see them read-only. M14 ends here, with the full browser suite passing.

One small fix rides along: the setup page tells native installs how to get a new link.

## Context

- [Decision 0006](../decisions/0006-alert-destinations.md) and the M14 spec, [`docs/superpowers/specs/2026-12-11-alert-destinations-design.md`](../superpowers/specs/2026-12-11-alert-destinations-design.md). Build its Dashboard part exactly as written.
- T-074's endpoints in `docs/api/openapi.json`, and its Notes.
- `apps/web/src/app/(app)/teams/[teamId]/settings/notifications/page.tsx`, and `components/webhook-settings.tsx` with its test, which this task replaces.
- The kit in `components/kit/`, and `apps/web/AGENTS.md`.
- `apps/web/e2e/monitoring.spec.ts`: today's webhook test.
- `apps/web/src/components/setup-form.tsx`: its `NEW_LINK` is Docker's command only. Since T-073, a native install gets a new link by running the installer again, which prints one while no account exists (README, Install).

## Deliverables

1. **The client** regenerated from `openapi.json`. Nothing in the dashboard still reads the team's `webhookUrl`.
2. **The page:**
   - **The list,** with each destination's last result, and its empty state.
   - **The Add and Edit dialog:**
     - the type: Slack, with the line about Mattermost, Rocket.Chat and Discord, or Webhook
     - the name and the URL
     - the events, grouped into Problems and Successes, with the spec's defaults
     - the "Production instances only" switch
   - **After creating a Webhook,** its secret, shown once with a copy field.
   - **Edit** leaves the URL empty to keep it, with the hint as the placeholder.
   - **"Send test"** shows its result as a toast and updates the row.
   - **Delete** asks first.
   - **Roles:** admins see the list without the buttons, and developers see the sentence.
3. **The setup page's "new link" card** gives both ways: with Docker, today's command; without Docker, "run the installer again: it prints a fresh link", with the installer's command. No API change.
4. **Browser tests,** replacing today's webhook test:
   - add a Slack destination and a Webhook (its secret shown once)
   - edit the events and the Production switch
   - "Send test" against an address that refuses, showing its error on the row
   - delete
   - an admin's read-only view

## Acceptance criteria

1. **Unit tests:**
   - the list's states: empty, delivered, failed
   - the dialog's defaults and validation
   - Edit keeping the URL
   - the role views
   - the setup card's two ways
2. Lint, `tsc`, the unit tests and the build pass.
3. **Milestone end: the full browser suite passes in one run,** on a fresh stack. Its time goes in the Notes.

## Out of scope

- Any API change. If one is needed, describe it in Notes and stop.

## Notes
