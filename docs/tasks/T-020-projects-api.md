---
id: T-020
title: Projects, branches, builds and webhooks
area: api
status: done
depends_on: [T-019, T-022]
---

# T-020: Projects, branches, builds and webhooks

## Goal

A team connects a git repository as a project. A push reaches Zill through a signed webhook, or someone deploys a branch by hand, and either way a build is queued that will run the branch as an instance with its own URL.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md)
- [domain-model.md](../architecture/domain-model.md): Project, Branch, Build, Instance
- `apps/api/src/engine/jobs.ts` (T-019), the servers module (T-009)
- [open.md](../decisions/open.md): decisions 6, 8, 20, 21 and 22

## Deliverables

- **Team settings** (owners only): `PATCH /teams/:teamId` also accepts `baseDomain` (a DNS name; required before a project's first build), `tls` (`none` or `letsencrypt`) and `tlsEmail`. `GET /teams` returns them.
- **Entities and a migration:**
  - `Project`: team, name, slug (unique in the team), git URL (SSH or HTTPS), Odoo version (`16.0` to `19.0`), server, deploy key (public, and private encrypted), webhook secret (encrypted).
  - `Branch`: project, name (unique in the project), stage (`development` for now).
  - `Instance`: branch (one at most), server, id (8 lowercase letters and digits), HTTP and gevent ports (unique per server, a pair from 8100 upward), host name, status (`deploying`, `running`, `failed`, `removing`), current build.
  - `Build`: branch, run (T-009's `Run`, which holds status and log), commit SHA and message (filled in from the push, or from the playbook's result), trigger (`push` or `manual`), created by.
- **Endpoints** under `/teams/:teamId/projects` (everyone reads; owners and admins change):

  | Method and path | Does |
  |---|---|
  | `GET /`, `GET /:projectId` | Projects, with their branches, instances and latest builds |
  | `POST /` `{ name, gitUrl, odooVersion, serverId }` | Generates a deploy key and webhook secret. The response includes the public deploy key, the webhook URL (`ZILL_PUBLIC_URL` + `/api/webhooks/git/<projectId>`) and, only here, the webhook secret |
  | `POST /:projectId/branches/:branch/builds` | A manual build of the branch's head: creates the branch if new, then a build and a queued run, and enqueues `instance.deploy` |
  | `GET /:projectId/builds` | Builds, newest first, optional `?branch=` |
  | `DELETE /:projectId/branches/:branch` | Enqueues `instance.remove` when the branch has an instance; the engine deletes the branch afterwards |
  | `DELETE /:projectId` | 409 while the project has instances |

- **Webhook** `POST /webhooks/git/:projectId` (public): verifies GitHub (`X-Hub-Signature-256`), Gitea (`X-Gitea-Signature`) or GitLab (`X-Gitlab-Token`) against the project's secret over the raw body, constant-time; anything unverified gets 401 and changes nothing. A push to a branch queues a build like a manual one, with the push's commit and message. A push deleting a branch removes its instance. Other events answer 204.
- **Host names:** `<branch>-<project slug>.<base domain>`, lower-case, with anything outside `a-z0-9-` turned into `-`; when the first label would pass 63 characters, the branch part is shortened and a short hash added.
- **Logs while running:** `GET …/runs/:runId?logOffset=N` (T-009's run endpoint, and a project-scoped equivalent for builds) returns the log from character N and its total length, so the dashboard polls only what is new. Write `docs/api/logs.md` (one paragraph) describing this; it replaces the stream format planned in `docs/api/README.md`.
- **One build at a time per branch:** a new build while one is queued or running for the branch is still accepted and queued after it (the engine runs one run per server at a time).

## Acceptance criteria

End-to-end tests in `apps/api/test/` prove each of these (workers off), and the API's tests, lint and OpenAPI check pass:

1. Creating a project returns its public deploy key, webhook URL and secret; the secret and private key are stored encrypted and never returned again.
2. A webhook with a valid GitHub signature for a push to `main` creates the branch, a build with the push's commit and a queued run, and enqueues `instance.deploy` with ids only. The same for Gitea and GitLab.
3. A webhook with no signature, a wrong signature, or a valid signature over a different body gets 401 and creates nothing.
4. A push deleting a branch that has an instance enqueues `instance.remove`.
5. A manual build works for owners and admins, 403 for developers, 404 outside the team.
6. Host names: `feature/Login_Page` on project `acme-addons` with base domain `zill.test` gives `feature-login-page-acme-addons.zill.test`; a 100-character branch name gives a first label of at most 63 characters, different for two branches that share their first 60 characters.
7. Two instances on one server never get the same port.
8. `?logOffset=` returns only the part of the log after the offset, and the total length.
9. Building before the team has a base domain gets 409 with a message saying what to set.

## Out of scope

Running the deploy (T-021), stages and production databases (M3), custom domains, Odoo Enterprise.

## Notes

**Done.** All nine acceptance criteria are proven by `test/projects.e2e-spec.ts` and the unit tests in `src/modules/projects/`; the API's suite has 79 tests, passing on a freshly reset test server.

**Choices made here:**

- **A build reuses T-009's `Run`** for its status, log and times, so the engine's run machinery serves builds unchanged. The run's server is the instance's server.
- **The instance is created when its branch is first built:** its id, host name and ports are fixed then. Ports are the lowest free pair from 8100 on the server, chosen under a per-server advisory lock; a unique index backs it.
- **Values that reach the playbook are strictly checked:** branch names (a safe subset of git's rules) and git URLs (SSH or HTTPS) allow no `{{ }}`, spaces, quotes or leading `-`. Commit messages are stored, never passed to Ansible.
- **Webhooks** are verified over the raw body (`rawBody: true` in `main.ts` and the test app), in constant time; unknown projects and bad signatures both get 401. GitHub must be set to send JSON: form-encoded webhooks get 415 from the JSON-only guard.
- **Pushes before the team has a base domain get 409,** so the git provider shows the reason.
- **Deleting:** a branch without an instance goes at once, one with an instance through `instance.remove`. A project with instances, a server used by projects or instances, and a team with projects all get 409 (`ON DELETE RESTRICT`).
- **Logs:** `?logOffset=` on runs and builds (`docs/api/logs.md` replaces the planned stream format).
- **Team settings** are part of `PATCH /teams/:teamId` and appear wherever a team is returned. Let's Encrypt requires an email.

**Outside my area:**

- **Engine tests:** T-017 added `python_versions` and `wkhtmltopdf_version` to `server_bootstrap`'s result, which broke two engine tests that expected exactly four fields. They now check that the contract's fields are present. Server facts gained the two fields as well.
- **`docs/api/README.md`:** points to `logs.md`.

**For the next agents:**

- **T-021:** `zill_deploy_key` is the decrypted `Project.deployPrivateKey` for SSH URLs, `""` for HTTPS ones. After a successful deploy, set `Build.commit` and `commitMessage` from the result when they are empty or different, the instance `running` with `currentBuildId`, and after a removal delete the instance and its branch.
- **T-023:** creating a project returns `webhookSecret` once. Instances have `url`. Follow logs as `docs/api/logs.md` describes.
- **Proposal, not done:** a documented error body in OpenAPI (from the web agent) would let the dashboard type API errors.

