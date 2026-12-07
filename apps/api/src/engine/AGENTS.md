# Engine (`apps/api/src/engine`)

The engine does the slow work that touches servers. It runs BullMQ jobs, and each job runs an Ansible playbook against a managed server, stores its output and streams it to the dashboard. Later it also bridges the web shell.

The engine is part of the NestJS app, so the **Conventions** in [apps/api/AGENTS.md](../../AGENTS.md) apply here. The "api area" part of that file does not apply to you.

Read the root [AGENTS.md](../../../../AGENTS.md) first.

## Owns

Everything in `apps/api/src/engine/`.

## Does not touch

- Anything else in `apps/api/`, except registering `EngineModule` in `app.module.ts`, and adding dependencies to `apps/api/package.json` and with them `pnpm-lock.yaml`.
- Entities and migrations. The engine reads and updates entities through TypeORM but never defines or changes them. If you need a column, propose a task for the api area.
- `infra/ansible/`. You call playbooks; you never write or edit them.

## Contracts

**Reads** [docs/architecture/playbook-contract.md](../../../../docs/architecture/playbook-contract.md). Call only the playbooks it lists, with only the variables it lists. If you need something it does not describe, propose a task for the ansible area. Do not work around the contract.

**Writes** `jobs.ts` in this folder: every job name and its payload type. The api imports it to enqueue work. Payloads carry ids, never secrets. The processor loads secrets from the database when the job runs.

**Writes**, from M2, the stream format doc under `docs/api/`: the events the dashboard receives for live logs and the web shell.

## Target layout

Created by T-005 and later tasks. Folders appear when they first hold a file.

```
src/engine/
├─ engine.module.ts
├─ engine.config.ts      the engine's environment variables, validated at startup
├─ jobs.ts               job names and payload types (contract)
├─ ansible/              the runner: run directory, spawn, stream, clean up
├─ processors/           one BullMQ processor per job
├─ logs/                 storing and streaming build output
└─ shell/                the web shell bridge (M5)
```

Tests live next to the code as `*.spec.ts`, including tests that run real playbooks against the test server. The `test/` folder belongs to the api area.

## Configuration

The engine reads its environment only in `engine.config.ts`:

| Variable | Meaning |
|---|---|
| `REDIS_URL` | BullMQ's Redis |
| `ZILL_ANSIBLE_DIR` | The folder holding `ansible.cfg` and `playbooks/`: `infra/ansible` in the repo, wherever the image puts it in production |
| `ZILL_PLAYBOOK_TIMEOUT` | Seconds before a playbook run is killed. Default 1800 |

## Rules

- **Spawn without a shell.** Use an argument array, never a command string.
- **Secrets travel only in files.** The run directory is 0700, files with secrets are 0600, and the directory is deleted when the job ends, however it ends. Nothing secret goes into arguments, environment variables, logs or job payloads.
- **Host keys are checked.** Every run uses the server's recorded host key with strict checking.
- **Every run has a timeout.** A run that exceeds it is killed and recorded as failed.
- **A failed playbook is a failed job, not a crash.** Record the failure and its output; never let an exception escape the processor.
- **Jobs can be retried safely.** Playbooks are idempotent, so the engine may run one again after a failure.
- **One operation at a time per instance.** Two jobs must not change the same instance at once.
