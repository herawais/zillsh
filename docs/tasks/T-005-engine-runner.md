---
id: T-005
title: Ansible runner
area: engine
status: todo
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
