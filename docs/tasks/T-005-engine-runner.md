---
id: T-005
title: Ansible runner
area: engine
status: done
depends_on: [T-002, T-004]
---

# T-005: Ansible runner

## Goal

The engine can run a playbook against a server and stream its output, exactly as the playbook contract describes. Every later feature that touches a server is built on this.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md) and [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)
- [playbook-contract.md](../architecture/playbook-contract.md): you implement the caller's side of it
- [overview.md](../architecture/overview.md): Security rules

## Deliverables

- `engine.config.ts`, validating the variables listed in the engine brief's Configuration section.
- `engine.module.ts`, registered in the app, with BullMQ connected through `REDIS_URL` and one queue named `engine`.
- An Ansible runner service. Given a target (host, port, user, private key, host key), a playbook name and variables, it:
  - creates the run directory and its files with the modes the contract lists;
  - spawns `ansible-playbook` with an argument array and no shell, in `ZILL_ANSIBLE_DIR`;
  - passes each output line to a callback as it arrives;
  - stops the process after a timeout;
  - returns the exit verdict and the parsed result file;
  - deletes the run directory in every case.
- Tests, listed below.

## Acceptance criteria

`dc run --rm dev pnpm --filter @zill/api test` exits 0 and includes tests in `src/engine/` proving each of these. Tests reach `testserver` with `ZILL_TESTSERVER_KEY` and `ZILL_TESTSERVER_HOST_KEY`.

1. **Queue:** a job added to the `engine` queue reaches a processor defined in the test.
2. **Success:** running `server_bootstrap` against `testserver` succeeds and returns the four result fields.
3. **Streaming:** output lines reach the callback while the playbook is still running, not all at the end.
4. **Failure:** an unreachable host gives a failed verdict, not an exception that escapes the job.
5. **Host key:** a wrong host key makes the run fail.
6. **Timeout:** a run that exceeds its timeout is killed and reported as failed.
7. **Cleanup:** after success, failure and timeout alike, the run directory is gone.
8. **Secrets:** the key file has mode 0600, the run directory 0700, and no variable or secret appears in the spawned command's arguments.

## Out of scope

Real jobs and processors, `jobs.ts`, the Server entity, storing logs, streaming logs to the browser, the web shell. The first real job arrives in M1 once servers exist in the database.

## Notes

**Done.** All eight acceptance criteria are proven by tests in `src/engine/`, and the API's full suite passes (17 tests). One test bootstraps the test server for real: about 100 seconds on a fresh server, 13 on a bootstrapped one. The API also starts in compose with the engine loaded and answers `/health`.

**Stack:** BullMQ 6.7 with `@nestjs/bullmq` 12 and `ioredis`. BullMQ 6 no longer bundles `ioredis`, so it is now a direct dependency.

**Choices made here:**

- **`AnsibleRunner` is a plain class** that takes its config and, for tests, a spawn function. Nest builds it with a factory, so tests construct it directly and record what it spawns.
- **The child process gets a minimal environment** (`PATH`, `HOME`, locale, Ansible settings), so the API's own secrets such as `DATABASE_URL` never reach Ansible.
- **SSH master connections live in the run folder** (`ANSIBLE_SSH_CONTROL_PATH_DIR`). With Ansible's default location, a later run to the same host and user could reuse a master connection opened with another key, skipping the host-key check.
- **The child runs in its own process group,** so a timeout stops `ansible-playbook` and its SSH children together: SIGTERM, then SIGKILL after 5 seconds.
- **Input checks:** Ansible evaluates `{{ … }}` in inventory values, so the runner rejects any host, user, port, host key or playbook name that is not plain, and a test proves it. The engine brief now warns that values in `vars` need the same care.
- **`PYTHONUNBUFFERED=1`** makes Ansible's output arrive line by line instead of in blocks.

**Outside my area, for the owner to review:**

- **`pnpm-workspace.yaml`:** denied the install script of `msgpackr-extract`, an optional native speed-up for BullMQ's serializer that falls back to JavaScript.
- **A correction to T-003's notes.** Reading that file showed T-003 also added a `minimumReleaseAgeExclude` list for `next@16.5.1` and its helper packages. pnpm 12 refuses packages published only recently, a supply-chain safety delay, and Next.js 16.5.1 was that new. The exemption is pinned to that exact version, so it stops applying with the next upgrade. T-003's notes did not mention it.

**For the next agents:**

- **Anyone running the API's tests** must start the test server first; the runner's tests stop with that instruction otherwise. The api brief does not say so yet, and it belongs to the api area.
- **M1:** the first real job needs `jobs.ts` (a contract) and a processor that loads the server's key from the database by id, never from the job payload.
- **Known limit:** if the API process stops mid-run, the detached playbook keeps running to its end. A job-level retry is safe because playbooks are idempotent.
