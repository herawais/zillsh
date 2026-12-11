---
id: T-081
title: Server edit and a repository's branches in the API
area: api
status: in_progress
depends_on: [T-080]
---

# T-081: Server edit and a repository's branches in the API

## Goal

A server's name and connection can be edited. A changed connection is never trusted on the old host key. The dashboard can list a repository's branches before anything deploys.

## Context

- [Decision 0008](../decisions/0008-owner-batch-2026-12-11.md), point 3: items 2 and 3 are yours. Build them as written.
- `apps/api/src/modules/servers/`:
  - **`servers.service.ts`:**
    - `create`
    - `scanHostKey`, which stores `scannedHostKey`
    - `bootstrap`, which confirms the fingerprint when `hostKey` is empty
    - `remove`
  - `dto.ts`, `entities.ts`, `servers.controller.ts`
  - `this-server.service.ts`, for what makes a server "This server"
- `apps/api/src/modules/instances/`:
  - **`git.ts`:** `GIT_URL`, `isBranchName` and `isHttpsUrl`
  - **`repositories.service.ts`:** attach, and the branch change
  - **`entities.ts`:** a repository's deploy key. The private half is a secret, encrypted at rest.
- `apps/api/test/servers.e2e-spec.ts`, and the repositories e2e spec
- **For the SSH listing:** `infra/ansible/tests/sample-addons.sh` publishes `git@testserver:/srv/git/sample_addons.git` and authorizes a deploy key (see `infra/ansible/AGENTS.md`, Test fixture).
- **The contract:** `docs/api/openapi.json` and `docs/api/README.md`, which you own.

## Deliverables

1. **`PATCH /teams/:teamId/servers/:serverId`**, owners and admins only, with any of `name`, `host`, `port` and `sshUser`:
   - **Validation** is the same as adding a server, and a name must be unique in the team.
   - **A changed `host`, `port` or `sshUser`** clears `hostKey` and `scannedHostKey`, and sets the status to `new`.
     - The existing steps then apply: scan, confirm the fingerprint, bootstrap.
     - Until they're done, the engine runs nothing on that server. If anything queued for a server in status `new` today could still run, refuse it.
   - **"This server"** takes only `name`. Any other field gets a 400 with a plain message.
   - **A server with a run queued or running** gets a 409: "Wait for the current run to finish."
   - **Activity** records the edit, with the fields that changed but never their values. A key isn't among them anyway.
   - **The response** is the `ServerDto`.
2. **The branch listing**, for anyone in the team who can see the instance:
   - **`GET /teams/:teamId/instances/:instanceId/repositories/branches?url=<https url>`** lists a public HTTPS repository before it's attached.
   - **`GET /teams/:teamId/instances/:instanceId/repositories/:repositoryId/branches`** lists an attached repository: over SSH with its deploy key, or over HTTPS.
   - **Both return** `{ branches: string[], defaultBranch: string | null }`:
     - the branch names (`refs/heads/*` only), sorted
     - at most 500, so give a value for `truncated` too
     - the default branch from the advertised `HEAD`
   - **How it fetches:** no git binary, and no file on disk.
     - **HTTPS:** git's smart HTTP ref advertisement (`<url>/info/refs?service=git-upload-pack`). HTTPS only, 10 s at most, no redirects to another host, and nothing private: the same address rules as delivery in M14 (decision 0006, point 6).
     - **SSH:** run `git-upload-pack '<path>'` over SSH with the deploy key, held in memory, with `ssh2` (already a dependency), and read the advertisement up to the flush packet, then close. Unknown git hosts' keys are accepted on first contact, as the deploy playbook does with `StrictHostKeyChecking=accept-new`. Say so in a comment.
   - **A failure** is a 422 with one plain line saying what to do:
     - "Zillsh can't read this repository. Add the deploy key to it, then try again."
     - "The repository wasn't found."
     - "The git host didn't answer in 10 seconds."
   - **The deploy key never appears** in logs, errors or responses.
   - **Enterprise repositories** get a 400: their branch is the instance's version.
3. **A branch change before the first deploy:** changing an attached repository's branch queues nothing when the repository has never been deployed, just as attaching queues nothing. Once it has been deployed, the change keeps today's update.
4. **The contract:** `openapi.json` and `docs/api/README.md` describe the new endpoints, their errors and the new server rules.

## Acceptance criteria

1. **`tsc` and lint pass.**
2. **Unit tests:**
   - the pkt-line parser: refs, `HEAD`'s `symref`, a truncated list and a malformed reply
   - the PATCH rules
   - the branch-change rule
3. **API e2e specs, run once at the end:**
   - **Edit:** the name; a new host clears the key and sets status `new`; a new bootstrap then needs a confirmed fingerprint; "This server" refuses `host`; a running bootstrap gives 409; a developer gets 403.
   - **SSH listing** against the test server's sample repository, with its deploy key authorized through `sample-addons.sh authorize`: `main` is listed and is the default. Without the key, you get the 422 message.
   - **HTTPS listing:** a local smart-HTTP responder in the spec, or a unit test, if the e2e setup allows nothing private. Say which you chose.
   - **The branch-change rule:** before a deploy, nothing is queued.

## Out of scope

- The dashboard (T-082).
- Moving a server's instances, or changing its key pair.
- Listing tags or commits.

## Notes
