---
id: T-021
title: Deploy and remove jobs
area: engine
status: todo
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
