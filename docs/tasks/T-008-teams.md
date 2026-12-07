---
id: T-008
title: Teams, roles and invites
area: api
status: todo
depends_on: [T-007]
---

# T-008: Teams, roles and invites

## Goal

Users create teams, invite people with a link, and give each member a role. Every team-owned resource in later tasks is reached through the team guard built here.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md)
- [domain-model.md](../architecture/domain-model.md): Team, Membership
- [open.md](../decisions/open.md): decisions 5 (roles) and 16 (joining a team)

## Deliverables

- **Entities and a migration:** `Team` (name), `Membership` (user, team, role `owner`, `admin` or `developer`; one per user and team) and `Invite` (team, role, SHA-256 of the token, created by, expires at = 7 days, accepted at, accepted by).
- **A team guard** for every route under `/teams/:teamId`: no membership gives 404, never 403. A route declares the roles it allows; other members get 403.
- **Endpoints:**

  | Method and path | Roles | Does |
  |---|---|---|
  | `GET /teams` | any user | My teams, each with my role |
  | `POST /teams` `{ name }` | any user | Creates a team; the creator becomes its owner |
  | `PATCH /teams/:teamId` `{ name }` | owner | Renames |
  | `DELETE /teams/:teamId` | owner | Deletes the team and its memberships and invites |
  | `GET /teams/:teamId/members` | all | Members with name, email and role |
  | `PATCH /teams/:teamId/members/:userId` `{ role }` | owner, admin | Changes a role (see rules) |
  | `DELETE /teams/:teamId/members/:userId` | owner, admin, or the member themself | Removes a member, or leaves |
  | `POST /teams/:teamId/invites` `{ role }` | owner, admin | Returns `{ token, expiresAt }`. The token is shown only here |
  | `GET /teams/:teamId/invites` | owner, admin | Pending invites, without tokens |
  | `DELETE /teams/:teamId/invites/:inviteId` | owner, admin | Revokes |
  | `GET /invites/:token` | public | `{ teamName, role, expiresAt }`, or 404 when unknown, used or expired |
  | `POST /invites/:token/accept` | public | Logged in: joins. Logged out, with `{ name, email, password }`: creates the account, joins and logs in. Logged out with an email that already has an account: 409 "Log in first", and nothing changes. Already a member: 409 |

- **Role rules** (the default for open decision 5):

  | Action | owner | admin | developer |
  |---|---|---|---|
  | See the team, its members and its servers | yes | yes | yes |
  | Invite, change roles, remove members | yes | yes, except owners | no |
  | Grant or remove the owner role | yes | no | no |
  | Add, bootstrap and delete servers (T-009) | yes | yes | no |
  | Rename or delete the team | yes | no | no |

  A team always keeps at least one owner: demoting, removing or the leaving of the last owner gets 409.
- **`GET /auth/me`** also returns my teams with my role.
- **Docs:** add `Invite` and the role table to `domain-model.md`. Regenerate `docs/api/openapi.json`.

## Acceptance criteria

End-to-end tests in `apps/api/test/` prove each of these, and the API's tests, lint and OpenAPI check pass:

1. Every `/teams/:teamId` route answers 404 to a user outside the team.
2. A developer gets 403 when inviting or changing roles; an admin gets 403 when granting or removing the owner role.
3. An invite link works once: a second accept gets 404. An expired invite gets 404. The database holds only the token's hash.
4. Accepting while logged out creates the account, adds the membership with the invited role and returns a session cookie. Accepting while logged out with an existing account's email gets 409, sets no cookie, and leaves that account's password and memberships unchanged.
5. The last owner cannot be demoted, removed or leave (409). With two owners, one can leave.
6. `GET /auth/me` lists the user's teams and roles.

## Out of scope

Servers, email, transferring resources between teams.

## Notes
