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
├─ cluster/              the Kubernetes cluster Zillsh runs in (decision 0017)
│  ├─ cluster-client.ts  ClusterClient.connect(): the only code that calls Kubernetes
│  ├─ pods.ts            a pod within the `restricted` standard, and Jobs: run to their end, or followed line by line
│  ├─ instance-files.ts  an instance's odoo.conf and Nginx site, and what keeps its mail in
│  ├─ instance-objects.ts  everything an instance is in the cluster, as Kubernetes objects
│  ├─ cluster-instances.ts  carries out an instance's runs there, and puts interrupted ones right
│  ├─ certificates.ts    what cert-manager says of the domains' certificates
│  ├─ instance-pods.ts   InstancePods: an instance's log, a shell and commands in its Odoo pods
│  ├─ mail-catcher.ts    MailCatcher: reads the cluster's caught mail, in Mailpit's pod
│  ├─ pod-log.ts         a container's output as lines, pages and a search
│  ├─ rights.ts          the chart's Role, as the engine needs it
│  └─ checks.ts          the checks of "This cluster"
├─ metrics/
│  ├─ metric.entity.ts      the engine's own data: one reading per server or instance per minute
│  ├─ parse.ts              the one read-only command, and its parser
│  ├─ pod-metrics.ts        the same readings from metrics.k8s.io, for the cluster
│  └─ metrics-collector.ts  collects every minute, prunes after 7 days (job schedulers)
├─ processors/
│  ├─ engine-workers.module.ts  loaded only when ZILL_ENGINE_WORKERS is not false
│  ├─ engine.processor.ts       the queue's one processor; dispatches by job name
│  ├─ run-job.ts                the job a run is for, as Zillsh's records name it; a new kind of run needs its line
│  ├─ server-create.ts          the server.create job: a machine at a provider, then server.bootstrap
│  ├─ cloud-config.ts           the user data of that machine: root's key and its host key
│  ├─ server-bootstrap.ts       the server.bootstrap job
│  ├─ cluster-check.ts          the cluster.check job
│  ├─ playbook-runs.ts          claims a run, carries it out on a server or in the cluster, records its end
│  ├─ run-log.ts                appends output to Run.log in ordered batches
│  └─ stale-runs.ts             at startup, fails runs a restart interrupted
├─ logs/                 later: storing and streaming run output
└─ shell/                later: the web shell bridge (M5)
```

Tests live next to the code as `*.spec.ts`, including tests that run real playbooks against the test server. The `test/` folder belongs to the api area.

**Start the test server before running the API's tests:** `dc up -d --wait testserver`. The runner's tests stop with that instruction if it is not running. A fresh test server makes the first run take about two minutes; later runs take seconds.

**Creating a server at a provider** (`server-create-cloud.spec.ts`) also needs `dc up -d --wait cloudserver`, the machine the fake Hetzner and DigitalOcean APIs create; without it that file is skipped. One machine exists at a time, and what a bootstrap installed stays in the container: for a fresh one, `dc up -d --wait --force-recreate cloudserver`.

**The cluster** (`cluster-check.spec.ts`, `cluster-instance.spec.ts`, an instance's whole life there, `cluster-domains.spec.ts`, its domains and certificates, `cluster-backups.spec.ts`, its backups, restores and copies, `cluster-tools.spec.ts`, its log, shell, metrics and sizes, and `cluster-mail-login.spec.ts`, its caught mail and login links) needs `dc up -d --wait cluster testserver s3`; without the cluster those files are skipped.

## Using Kubernetes

Inject `ClusterClient` and call `connect()` once per run. Every call is to the instances' namespace and throws a `ClusterError` whose message is safe to log. The chart's Role gives the rights: `rights.spec.ts` fails when `rights.ts` and the chart differ. Never log an error of the client library itself: it holds the whole answer.

**An instance's runs are one piece of code** for servers and the cluster (T-133). A processor prepares a playbook's variables and records what its result says; `PlaybookRuns.execute` then runs the playbook, or for a server of kind `cluster` gives the same name and variables to `ClusterInstances.run`, which gives back the same result. So a new variable or result of a playbook also needs its meaning in `cluster-instances.ts`, or a clear refusal there and in the API (`refuseCluster`, `supportsOf`). **An instance's database in the cluster** has the name its record says (`databaseOf` in `modules/instances/rules.ts`), never `zill_<id>` by itself, and only `InstanceRun.drop` deletes one. What an instance looks like in the cluster is in [cluster-layout.md](../../../../docs/architecture/cluster-layout.md).

## Using the runner

Inject `AnsibleRunner` and call `run({ target, playbook, vars, onLine, timeoutMs })`. It resolves to `{ ok, exitCode, timedOut, result }` and never rejects for a failed playbook, an unreachable server or a timeout. It throws only for invalid input: a playbook name, host, user, port or host key that could change what Ansible runs. Ansible evaluates `{{ … }}` in the inventory, hence those checks. `vars` may hold any text: the runner writes `vars.json` as one mapping tagged `!unsafe`, which Ansible never renders (T-061). **Never tag a single string `!unsafe`:** Ansible 2.22 then reads it as if unquoted, so `"17.0"` becomes a number.

## Running commands on servers

Besides playbooks, `EngineModule` exports two ways to reach a server (contracts for the api):

- **`SshExec.run(target, ['journalctl', '-u', 'zill-odoo@<id>', ...])`** runs one command as the management user and returns `{ exitCode, stdout, stderr }`. Each argument is quoted for the remote shell; build commands from constants and checked values only.
- **`ShellSessions`** opens `sudo -iu zill_<id>` in a pseudo-terminal for the web shell: `open()`, `read(offset)` or `subscribe()`, `write()`, `close()`. Sessions belong to the user who opened them, end after 15 minutes idle or 2 hours, at most 20 at once, and all close when the API stops. `start()` makes a session of any other terminal: the api gives it `InstancePods.shell` in the cluster, so both have the same limits and owner check.

**`InstancePods`** is the same for an instance in the cluster (contract for the api): `log()`, `download()`, `shell()` and `run(instance, ['psql', …])`, one fixed command in a running Odoo pod with its database's settings. It throws `NoPod` when none runs, and `ClusterError` when Kubernetes doesn't answer. Closing the connection of an exec does not end its command.

**`MailCatcher`** is for the mail caught in the cluster (contract for the api): `get(url)`, what Mailpit's API answers, or null for its 404. Every instance's messages are there: the api checks the tag, as on a server. It throws `ClusterError` when no catcher runs or it doesn't answer.

## Configuration

The engine reads its environment only in `engine.config.ts`:

| Variable                 | Meaning                                                                                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REDIS_URL`              | BullMQ's Redis                                                                                                                                                                                            |
| `ZILL_ANSIBLE_DIR`       | The folder holding `ansible.cfg` and `playbooks/`: `infra/ansible` in the repo, wherever the image puts it in production                                                                                  |
| `ZILL_PLAYBOOK_TIMEOUT`  | Seconds before a playbook run is killed. Default 3600: a first deploy on a busy server can build packages for 30 minutes                                                                                  |
| `ZILL_ENGINE_WORKERS`    | `false` turns off job processing and the startup sweep in this process. Default `true`. The API's tests set it to `false`                                                                                 |
| `ZILL_ODOO_SOURCE_URL`   | Optional, unset in production: where Odoo's code is cloned from in place of GitHub, passed as `zill_odoo_repo`. An `https://`, `http://` or `git://` URL without a user name, password, query or fragment |
| `ZILL_RELEASE_MIRROR`    | Optional, unset in production: a base URL in place of `https://github.com` for the release files, passed as `zill_release_mirror`. An `https://` or `http://` URL, same rules; a final slash is dropped   |
| `ZILL_PACKAGE_INDEX_URL` | Optional, unset in production: a package index in place of PyPI for the builds of instances in the cluster, given to pip and uv. An `https://` or `http://` URL, same rules                               |

`compose.dev.yml` sets all three to its mirror service, for `api` and `dev`. Empty is unset.

The engine runs `ansible-playbook`, `ssh`, `ssh-keygen` and `ssh-keyscan` from `PATH`, and gives them only `PATH` and `HOME` from its own environment. Its private folders (`zill-run-*`, `zill-ssh-*`) go in the system's temporary folder. What a host must provide for that, in Docker or in a native install, is in "Running the API" in [docs/api/README.md](../../../../docs/api/README.md#running-the-api).

## Rules

- **Spawn without a shell.** Use an argument array, never a command string.
- **Secrets travel only in files.** The run directory is 0700, files with secrets are 0600, and the directory is deleted when the job ends, however it ends. Nothing secret goes into arguments, environment variables, logs or job payloads.
- **Host keys are checked.** Every run uses the server's recorded host key with strict checking.
- **Every run has a timeout.** A run that exceeds it is killed and recorded as failed.
- **A failed playbook is a failed job, not a crash.** Record the failure and its output; never let an exception escape the processor.
- **Jobs can be retried safely.** Playbooks are idempotent, so the engine may run one again after a failure.
- **One run at a time per server, or in the cluster per instance,** and for a copy there also its source. A job for one that already has a running run waits and is retried later, without failing and without blocking others. This also keeps two jobs from changing the same instance at once.
