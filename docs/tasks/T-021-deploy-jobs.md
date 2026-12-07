---
id: T-021
title: Deploy and remove jobs
area: engine
status: done
depends_on: [T-018, T-020]
---

# T-021: Deploy and remove jobs

## Goal

A queued `instance.deploy` job turns a build into a running instance, and `instance.remove` takes one away, with the log filling in while they run.

## Context

- [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)
- [playbook-contract.md](../architecture/playbook-contract.md): `instance_deploy`, `instance_remove` (T-018)
- T-020's entities, T-011's `ServerBootstrap` as the pattern to follow

## Deliverables

- **`instance.deploy`:** claims the run; loads the build, branch, project, instance and server; decrypts the server key and the deploy key in memory; runs `instance_deploy` with the variables the contract lists (`zill_database: fresh`, `zill_demo: true` for development branches); on success stores the result's commit and message on the build, and sets the instance `running` with that build as current; on failure the run and the instance end `failed`.
- **`instance.remove`:** runs `instance_remove`; on success deletes the instance and its branch.
- **One run at a time per server:** a job for a server with a running run waits and retries later (for example a Postgres advisory lock per server, and moving the job back to the delayed set), without failing and without blocking other servers.

## Acceptance criteria

Tests in `src/engine/` prove each of these against the test server and T-018's fixture repository, and the API's tests and lint pass:

1. A deploy job for a new branch ends with the run `success`, the build holding the fixture's commit, and the instance `running`; its host name answers with Odoo's login page through the test server's Nginx.
2. A second deploy after a new commit to the fixture reports the new commit.
3. A remove job leaves the instance and branch deleted, and the test server holds no trace of it (T-018's criterion 6).
4. Two jobs for the same server run one after the other, both succeeding.
5. A deploy with a wrong deploy key ends `failed`, with no key in the log.

## Out of scope

Stages (M3), backups (M4).

## Notes

**Built** (`src/engine/processors/`):
- `playbook-runs.ts`: the steps every playbook job shares. `claim` starts a run only if it is still `queued`; `execute` runs one playbook with the run's log growing as it goes and never throws (anything that goes wrong becomes a log line and a failure); `finish` records the outcome. `server-bootstrap.ts` now uses it too.
- `instance-jobs.ts`: `InstanceDeploy` and `InstanceRemove`, as the deliverables say. The deploy key is decrypted only for SSH repository URLs; a public HTTPS repository gets `""`. A failed deploy or removal raises a `run_failed` notification (T-038's `AlertsService.runFailed`).
- **One run at a time per server** is an in-memory set of busy servers in `EngineProcessor`. A job for a busy server goes back to the delayed set for 5 seconds (`moveToDelayed` plus `DelayedError`), so it neither fails nor holds a worker. Jobs without a run (metrics, notifications) skip the lock. `ponytail:` in the code: Zill runs one engine process; with several, use a Postgres advisory lock per server instead.

**Verified** by `instance-jobs.spec.ts`, end to end: the API app enqueues and a second Nest context in the same test, with `EngineWorkersModule`, processes. It runs against the compose test server and T-018's fixture, and takes about 15 minutes on a test server whose Odoo 17.0 source is already cloned (about 25 on a fresh one).
1. The deploy run ends `success`; the build holds `c523b28…` and "Add the sample module"; the instance is `running` with that build as current; and `http://testserver/web/login` with `Host: main-sample-addons.zill.test` answers 200 with the login form.
2. After `sample-addons.sh commit`, a second deploy of the same instance reports the new commit.
3. Both removal runs succeed. No branch or instance rows are left, and on the server there is no user, home, site, database or active unit for either instance.
4. A bootstrap and a deploy queued while it runs: the deploy starts only after the bootstrap has finished.
5. A project whose deploy key the git server does not know: the run ends `failed`, the log shows `Permission denied (publickey)` with no key material, the instance is `failed`, and a "Build of main on Unknown key failed" notification exists.

- Since T-033, the deploy sends `zill_mail_catcher`: `true` unless the branch is production.
- Shared helpers for tests on the test server are in `test/testserver.ts`: the target, the fixture script, and `viaNginx` (Node's `fetch` drops a `Host` header, so it uses `node:http`).

**For T-026:** `InstanceDeploy.vars()` returns the contract's variables; T-026 replaces the fixed `zill_database: 'fresh'` and `zill_demo: true` by the stage's.
