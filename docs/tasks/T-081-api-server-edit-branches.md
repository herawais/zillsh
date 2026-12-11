---
id: T-081
title: Server edit and a repository's branches in the API
area: api
status: done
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

**What was built:**

- **`PATCH /teams/:teamId/servers/:serverId`** (`server-edit.ts` holds the rules). The body's connection field is **`user`**, not `sshUser`: `POST /servers` and `ServerDto` call it `user`, and the task asked for the rules of adding a server. A name is unique in the team ignoring case, checked only when an edit changes it: `POST /servers` still doesn't check, and existing teams may hold duplicates (the e2e spec's servers are all "Test server"). An edit that changes nothing records nothing. Activity kind `server.edited`, message "Server web-1 edited: host, SSH port". A `changed` `server` frame follows.
- **Runs on a `new` server are refused in the API**, before they're queued: `lockReadyServer` (`instances/server-ready.ts`) runs in each transaction that inserts an instance run (updates, so pushes and every change that queues one, settings saves, restarts, backups, the backup schedule's included, restores, removals), with `FOR SHARE` on the server row, so a concurrent edit, which takes it `FOR UPDATE` and refuses while a run is queued, can't interleave. 409 with the new conflict code `server_not_ready`. The condition is status `new`; a server whose re-bootstrap is queued or failed has a key the user confirmed, and is treated as today. No engine change was needed: the engine already refuses to run a playbook, open a shell or collect metrics without a trusted host key.
- **The listing** (`git-refs.ts` parses the advertisement for both transports):
  - **HTTPS** (`git-http.ts`) reuses delivery's `resolveTarget` and pinned lookup from `monitoring/targets.ts`.
  - **SSH** (`git-ssh.ts`), as the coordinator decided on 2026-12-11 instead of `ssh2`, which isn't a dependency: the system `ssh` client, spawned with an argument array, runs `git-upload-pack '<path>'` with the deploy key in a private `mkdtemp` folder (0600), removed in a `finally` however the listing ends, as the Ansible runner does. `-F /dev/null`, `IdentitiesOnly`, `BatchMode`, `ConnectTimeout=10`, `StrictHostKeyChecking=accept-new` with known_hosts in the same folder (so every listing is a first contact, like the deploy playbook), `GlobalKnownHostsFile=/dev/null`. Once the advertisement's flush arrives, a flush goes to stdin and ssh is stopped.
  - **Address rules for both:** `resolveHost`, split out of `resolveTarget`, resolves the host once and refuses private addresses in production; ssh connects to the address checked. Development allows any, so the test server works. This closes the question of private SSH hosts the conservative way.
  - Reading stops at the flush, or at 8 MiB: refs come sorted, so a cut after `refs/heads/` loses no branch, and one before it sets `truncated`. Branch names that `isBranchName` refuses are left out, so every listed name can be attached. 10 s in all.
  - **Messages:** the task's three, plus 401/403 over HTTPS ("…Attach it with its SSH address and a deploy key."), a private address in production ("Zillsh doesn't list repositories on private addresses. Type the branch's name."), and an unreachable host. ssh's output is only matched (publickey refused, repository not found or not a git repository, timed out; else exit 255 is unreachable and any other code not found), never passed on. The README lists all six.
- **HTTPS listing tested by unit test, with a local smart HTTP responder** (`git-http.spec.ts`): the API takes `https://` URLs only and wouldn't trust a test certificate, so the spec calls the listing with `http://`, which development allows, as delivery does. The e2e spec covers the endpoints' validation, roles, 404s, the 422 (port 1 on 127.0.0.1) and the Enterprise 400. **SSH listing tested by e2e** against the test server's sample repository, and by unit tests for URL parsing, error mapping, private addresses, a refused connection, a host that never answers, and no `zill-git-*` folder left behind.
- **The branch-change rule** (`repositoryChangeQueues` in `rules.ts`) is the one detach already used, now shared.

**Tests** (2026-12-11): `tsc` and lint pass.

- **Unit:** the server, listing and rule spec files, 39 tests, 1.6 s; all of `src/modules`, 135 tests, 8 s. After the SSH listing: `git-ssh`, `git-http`, `git-refs` and `targets` specs, 37 tests, 2.1 s.
- **API e2e,** before the SSH listing, once, with the test server and S3 up: servers, instances, backups and settings-files, 54 tests, 12 s, all passed (backups and settings-files because their run paths now check the server).
- **After the SSH listing,** the instances spec alone. The first run failed: the new SSH test hit its 30 s timeout because, on the fresh test server, the fixture's first `publish` installed git (`apt-get update` took about 30 s: the test server's apt log shows the install at 19:18:34, the run started at 19:18:01). With git installed, `publish` takes 220 ms. I raised that test's timeout to 120 s and reran the spec: 26 of 26 passed in 4.9 s, the SSH test in 0.7 s.

**For other areas:**

- **web (T-082):** the contract gains `PATCH /servers/:serverId` (`user`, not `sshUser`), the two branch endpoints, the activity kind `server.edited` and the conflict code `server_not_ready`. A private address in production gives a 422 telling the user to type the branch's name.
- **Proposed:** check name uniqueness on `POST /servers` too, after cleaning up duplicates.
