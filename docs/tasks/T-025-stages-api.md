---
id: T-025
title: Branch stages
area: api
status: todo
depends_on: [T-020]
---

# T-025: Branch stages

## Goal

Owners and admins mark a project's branches as development, staging or production, and production is protected from accidents.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md)
- [domain-model.md](../architecture/domain-model.md): Rules, What a stage means
- T-020's projects module

## Deliverables

- **`PATCH /teams/:teamId/projects/:projectId/branches/:branch` `{ stage }`** (owners and admins; making a branch production, or changing the production branch, is owners only). A project has at most one production branch: setting a second gets 409. Changing a branch's stage takes effect at its next build; the response says so.
- **`BranchDto`** already carries `stage`; branches created by a push start as `development`.
- **Production is protected:**
  - a push that deletes the production branch never removes its instance (the webhook answers 204 and logs nothing else);
  - removing the production branch by hand, and deleting its project, are owners only;
  - a production instance is never created on a different server from the project's (relevant when a branch becomes production later: the next build must still run on its instance's server).
- **Domain model:** document the stage rules as implemented.

## Acceptance criteria

End-to-end tests prove each of these, and the API's tests, lint and OpenAPI check pass:

1. An owner sets a branch to production and another to staging; a second production branch gets 409.
2. An admin can set development and staging, but gets 403 making a branch production or changing the production branch.
3. A webhook push deleting the production branch leaves its instance and queues nothing.
4. A developer gets 403 on every stage change.

## Out of scope

What a build does for each stage (T-026).

## Notes
