---
id: T-025
title: Branch stages
area: api
status: done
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

**Done.** All four acceptance criteria are proven by `test/stages.e2e-spec.ts`; the API's suite has 83 tests.

**Choices made here:**

- **One production branch per project is a partial unique index** (`UQ_branches_one_production`), so two simultaneous requests cannot both succeed; the API turns the violation into 409.
- **`PATCH …/branches/:branch` `{ stage }`** is for owners and admins; production (choosing it, or changing the branch that has it) is owners only. It returns the branch as `GET` shows it.
- **Production is protected:** a webhook deleting the production branch is ignored and its instance stays; by hand, only owners remove the production branch or delete a project that has one.
- **Instances never move servers,** so a branch that becomes production keeps building on its instance's server; nothing new was needed for that rule.

**For the next agents:**

- **T-026:** read `Branch.stage` when the deploy job runs, not when the build is queued.
- **T-027:** the endpoint answers 403 to admins for production choices; hide those options for them.

