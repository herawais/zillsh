---
id: T-011
title: Server bootstrap job
area: engine
status: todo
depends_on: [T-009]
---

# T-011: Server bootstrap job

## Goal

A queued `server.bootstrap` job actually bootstraps the server: the run's log fills in while it happens, and the server ends up `ready` with its facts, or `failed` or `unreachable` with a log that says why.

## Context

- [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)
- [playbook-contract.md](../architecture/playbook-contract.md): `server_bootstrap`
- The `Server` and `Run` entities and the secret helper from T-009

## Deliverables

- **A processor for `server.bootstrap`.** It loads the server and the run by id, decrypts the private key in memory only, marks the run `running`, and calls `AnsibleRunner` with the server's trusted host key.
- **Log while running:** output lines are appended to `Run.log` at least every 2 seconds, so a reader polling the run sees progress.
- **Outcome:**
  - success: run `success` with the playbook's result; server `ready` with the result as its facts;
  - Ansible reports the host unreachable (exit code 4, which includes a wrong host key): run `failed`, server `unreachable`;
  - anything else, including a timeout: run `failed`, server `failed`.
- **One attempt per job,** with no automatic retry: people retry by bootstrapping again.
- **`ZILL_ENGINE_WORKERS`** (engine config, default `true`): when `false`, the process registers no processors and skips the startup sweep below. The API's test setup sets it to `false` (T-007), so tests never take each other's jobs; this task's tests turn workers on for themselves. Add it to the engine brief's Configuration table.
- **No stuck runs:** when the API starts, runs left `running` by a previous process are marked `failed` with the line "Interrupted: Zill restarted during this run", and their servers `failed`. Runs still `queued` are left alone: their jobs survive in Redis and will run.
- **A job whose run is no longer `queued`** (for example, already failed) is skipped without touching the server.

## Acceptance criteria

Tests in `src/engine/` prove each of these against the test server, using `Server` and `Run` rows they create with the dev key, and the API's tests and lint pass:

1. A job ends with the run `success`, the server `ready` and facts holding the four result fields.
2. While the job runs, `Run.log` grows when read from the database.
3. An unreachable host and a wrong host key each end with the run `failed`, the server `unreachable`, and a log saying why.
4. The log never contains the private key.
5. A run left `running` is marked `failed`, with its server, when the engine starts; a `queued` run is not.
6. A job for a run that is not `queued` changes nothing.
7. With `ZILL_ENGINE_WORKERS=false`, a queued job stays queued and no sweep runs, and the API's full test suite passes.

## Out of scope

Streaming logs to the browser (M2), other playbooks.

## Notes
