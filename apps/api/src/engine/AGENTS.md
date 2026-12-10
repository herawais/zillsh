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

## Layout

Folders appear when they first hold a file. Those marked _later_ do not exist yet.

```
src/engine/
├─ engine.module.ts      BullMQ connection, the `engine` queue, the runner
├─ engine.config.ts      the engine's environment variables, validated at startup
├─ jobs.ts               job names and payload types (contract)
├─ ansible/
│  └─ ansible-runner.ts  AnsibleRunner.run(): run folder, spawn, stream, timeout, clean up
├─ ssh/
│  ├─ rules.ts           what a host, port, user and host key may look like (contract)
│  ├─ ssh-tools.ts       SshTools: generateKeyPair(), scanHostKey(); fingerprint()
│  ├─ ssh-files.ts       a private folder with one server's key and host key, and ssh's options
│  ├─ ssh-exec.ts        SshExec.run(target, command[]): one fixed command, its output
│  └─ shell-sessions.ts  ShellSessions: interactive shells as an instance's user (web shell)
├─ metrics/
│  ├─ metric.entity.ts      the engine's own data: one reading per server or instance per minute
│  ├─ parse.ts              the one read-only command, and its parser
│  └─ metrics-collector.ts  collects every minute, prunes after 7 days (job schedulers)
├─ processors/
│  ├─ engine-workers.module.ts  loaded only when ZILL_ENGINE_WORKERS is not false
│  ├─ engine.processor.ts       the queue's one processor; dispatches by job name
│  ├─ server-bootstrap.ts       the server.bootstrap job
│  ├─ run-log.ts                appends output to Run.log in ordered batches
│  └─ stale-runs.ts             at startup, fails runs a restart interrupted
├─ logs/                 later: storing and streaming run output
└─ shell/                later: the web shell bridge (M5)
```

Tests live next to the code as `*.spec.ts`, including tests that run real playbooks against the test server. The `test/` folder belongs to the api area.

**Start the test server before running the API's tests:** `dc up -d --wait testserver`. The runner's tests stop with that instruction if it is not running. A fresh test server makes the first run take about two minutes; later runs take seconds.

## Using the runner

Inject `AnsibleRunner` and call `run({ target, playbook, vars, onLine, timeoutMs })`. It resolves to `{ ok, exitCode, timedOut, result }` and never rejects for a failed playbook, an unreachable server or a timeout. It throws only for invalid input: a playbook name, host, user, port or host key that could change what Ansible runs. Ansible evaluates `{{ … }}` in the inventory, hence those checks. `vars` may hold any text: the runner writes `vars.json` as one mapping tagged `!unsafe`, which Ansible never renders (T-061). **Never tag a single string `!unsafe`:** Ansible 2.22 then reads it as if unquoted, so `"17.0"` becomes a number.

## Running commands on servers

Besides playbooks, `EngineModule` exports two ways to reach a server (contracts for the api):

- **`SshExec.run(target, ['journalctl', '-u', 'zill-odoo@<id>', ...])`** runs one command as the management user and returns `{ exitCode, stdout, stderr }`. Each argument is quoted for the remote shell; build commands from constants and checked values only.
- **`ShellSessions`** opens `sudo -iu zill_<id>` in a pseudo-terminal for the web shell: `open()`, `read(offset)` or `subscribe()`, `write()`, `close()`. Sessions belong to the user who opened them, end after 15 minutes idle or 2 hours, at most 20 at once, and all close when the API stops.

## Configuration

The engine reads its environment only in `engine.config.ts`:

| Variable                | Meaning                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `REDIS_URL`             | BullMQ's Redis                                                                                                            |
| `ZILL_ANSIBLE_DIR`      | The folder holding `ansible.cfg` and `playbooks/`: `infra/ansible` in the repo, wherever the image puts it in production  |
| `ZILL_PLAYBOOK_TIMEOUT` | Seconds before a playbook run is killed. Default 3600: a first deploy on a busy server can build packages for 30 minutes |
| `ZILL_ENGINE_WORKERS`   | `false` turns off job processing and the startup sweep in this process. Default `true`. The API's tests set it to `false` |

The engine runs `ansible-playbook`, `ssh`, `ssh-keygen` and `ssh-keyscan` from `PATH`, and gives them only `PATH` and `HOME` from its own environment. Its private folders (`zill-run-*`, `zill-ssh-*`) go in the system's temporary folder. What a host must provide for that, in Docker or in a native install, is in "Running the API" in [docs/api/README.md](../../../../docs/api/README.md#running-the-api).

## Rules

- **Spawn without a shell.** Use an argument array, never a command string.
- **Secrets travel only in files.** The run directory is 0700, files with secrets are 0600, and the directory is deleted when the job ends, however it ends. Nothing secret goes into arguments, environment variables, logs or job payloads.
- **Host keys are checked.** Every run uses the server's recorded host key with strict checking.
- **Every run has a timeout.** A run that exceeds it is killed and recorded as failed.
- **A failed playbook is a failed job, not a crash.** Record the failure and its output; never let an exception escape the processor.
- **Jobs can be retried safely.** Playbooks are idempotent, so the engine may run one again after a failure.
- **One run at a time per server.** A job for a server that already has a running run waits and is retried later, without failing and without blocking other servers. This also keeps two jobs from changing the same instance at once.
