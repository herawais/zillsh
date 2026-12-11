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

**Not done: the SSH listing is blocked.** Everything else is built and tested. The task said `ssh2` is "already a dependency"; it isn't, in `apps/api/package.json` or the lockfile. `pnpm add ssh2` stops with `ERR_PNPM_IGNORED_BUILDS` (`cpu-features@0.0.10`, `ssh2@1.17.0`): both have install scripts, and pnpm 12 refuses unreviewed ones. Allowing that means two lines under `allowBuilds` in `pnpm-workspace.yaml`, `cpu-features: false` and `ssh2: false` (scripts never run; ssh2 then works in pure JavaScript, its optional native crypto unused). That file is platform's, outside this area, so I stopped there. The OpenSSH binary can't stand in for ssh2 without writing the key to a file or an agent socket, against "no file on disk".

Until then, `GET …/repositories/:repositoryId/branches` answers **501** for an SSH repository ("Zillsh can't list an SSH repository's branches yet. Type the branch's name."), and the README says so. To finish, once the two lines are in:

1. `dc run --rm dev pnpm --filter @zill/api add ssh2` and `add -D @types/ssh2`.
2. `src/modules/instances/git-ssh.ts`: user, host, port and path from the URL (`user@host:path`, or `ssh://user@host:port/path`, where `/~x` becomes `~x`, as git does); ssh2's `Client` with the deploy key decrypted in memory, `readyTimeout` and an overall 10 s timer, and `hostVerifier: () => true` with the comment that, like the playbook's `StrictHostKeyChecking=accept-new`, an unknown git host's key is accepted (the control plane keeps no known_hosts for git hosts); `exec("git-upload-pack '<path>'")`, stdout fed to `new RefAdvertisement(false)` until it returns true, then `end()`. Errors: an `client-authentication` level → `unreadable`, the timer → `timeout`, `ENOTFOUND` or a channel that closes before the flush → `not_found`, anything else → `unreachable`. Never pass ssh2's error text on.
3. Replace `sshListing()` in `repositories.service.ts`, and drop "Not built yet" from `docs/api/README.md`.
4. The instances e2e spec: attach `git@testserver:/srv/git/sample_addons.git` after `fixture('publish')`, expect the 422 deploy-key message, then `fixture('authorize', deployKey)` and expect `main` listed and default.

**What was built:**

- **`PATCH /teams/:teamId/servers/:serverId`** (`server-edit.ts` holds the rules). The body's connection field is **`user`**, not `sshUser`: `POST /servers` and `ServerDto` call it `user`, and the task asked for the rules of adding a server. A name is unique in the team ignoring case, checked only when an edit changes it: `POST /servers` still doesn't check, and existing teams may hold duplicates (the e2e spec's servers are all "Test server"). An edit that changes nothing records nothing. Activity kind `server.edited`, message "Server web-1 edited: host, SSH port". A `changed` `server` frame follows.
- **Runs on a `new` server are refused in the API**, before they're queued: `lockReadyServer` (`instances/server-ready.ts`) runs in each transaction that inserts an instance run (updates, so pushes and every change that queues one, settings saves, restarts, backups, the backup schedule's included, restores, removals), with `FOR SHARE` on the server row, so a concurrent edit, which takes it `FOR UPDATE` and refuses while a run is queued, can't interleave. 409 with the new conflict code `server_not_ready`. The condition is status `new`; a server whose re-bootstrap is queued or failed has a key the user confirmed, and is treated as today. No engine change was needed: the engine already refuses to run a playbook, open a shell or collect metrics without a trusted host key.
- **The HTTPS listing** (`git-refs.ts` parses, `git-http.ts` fetches) reuses delivery's `resolveTarget` and pinned lookup from `monitoring/targets.ts` (now exported). It stops reading at the flush, or at 8 MiB: refs come sorted, so a cut after `refs/heads/` loses no branch, and one before it sets `truncated`. Branch names that `isBranchName` refuses are left out, so every listed name can be attached. Three messages beyond the task's three: 401/403 over HTTPS ("…Attach it with its SSH address and a deploy key."), a private address in production, and an unreachable host. The README lists all six.
- **HTTPS listing tested by unit test, with a local smart HTTP responder** (`git-http.spec.ts`): the API takes `https://` URLs only and wouldn't trust a test certificate, so the spec calls the listing with `http://`, which development allows, as delivery does. The e2e spec covers the endpoints' validation, roles, 404s, the 422 (port 1 on 127.0.0.1) and the Enterprise 400.
- **The branch-change rule** (`repositoryChangeQueues` in `rules.ts`) is the one detach already used, now shared.

**Tests** (2026-12-11): `tsc` and lint pass. Unit: the four new or changed spec files, 39 tests, 1.6 s; all of `src/modules`, 135 tests, 8 s. API e2e, once, with the test server and S3 up: servers, instances, backups and settings-files, 54 tests, 12 s, all passed (backups and settings-files because their run paths now check the server).

**For other areas:**

- **platform:** the two `allowBuilds` lines above, or permission for this area to add them.
- **web (T-082):** the contract gains `PATCH /servers/:serverId` (`user`, not `sshUser`), the two branch endpoints, the activity kind `server.edited` and the conflict code `server_not_ready`. A 501 from the attached listing means "type the name".
- **Proposed:** check name uniqueness on `POST /servers` too, after cleaning up duplicates. And the SSH listing reaches any host and port a team admin names, private ones included, which the HTTPS rules forbid in production; self-hosted git servers on private networks are a real use, so I left it open, as the task does.
