---
id: T-072
title: The API runs outside Docker
area: api
status: done
depends_on: [T-071]
---

# T-072: The API runs outside Docker

## Goal

The API and engine run as plain Node processes on a host, as the native install (T-073) will run them, with nothing that assumes Docker. Docker mode behaves exactly as before.

## Context

- [Decision 0005](../decisions/0005-install-without-docker.md), points 6 and 8.
- `apps/api/src/main.ts` and `config/config.ts` (`PORT`, and the API binds every interface today).
- `apps/api/src/cli.ts` (`setup-token`, `this-server-key`) and `modules/servers/this-server-key.ts` (`THIS_SERVER_HOST` is `host.docker.internal`).
- `infra/docker/api.Dockerfile`: how the image runs migrations (`typeorm migration:run -d dist/data-source.js`) and sets `ZILL_ANSIBLE_DIR` and `PATH` for Ansible.
- The engine's Ansible runner and SSH tools: where they write temporary files, keys and `known_hosts`, and what they expect on `PATH`.

## Deliverables

1. **Bind address.** An optional `HOST` setting, default `0.0.0.0` (today's behaviour), that the API listens on. Native mode sets `127.0.0.1`.
2. **"This server"'s host.** `ZILL_THIS_SERVER_HOST`, default `host.docker.internal`, replaces the constant. A wrong value (empty, or not a host name or IP) fails startup and the CLI with a message naming the variable.
3. **Migrations from a plain checkout.** A CLI command, `node dist/cli.js migrate`, applies pending migrations and exits, so a systemd unit can run it before the API starts. The image may keep its own command.
4. **Nothing assumes the container:**
   - Check every path the engine writes or reads (temporary files, SSH keys, `known_hosts`, Ansible's directory and home) and every program it runs (`ansible-playbook`, `ssh`).
   - Each must work for a non-root system user with its own home, given `ZILL_ANSIBLE_DIR` and a `PATH` with the venv's `bin`.
   - Fix what doesn't, and list what you checked in Notes.
5. **Docs:** `.env.example` and `docs/api/README.md` (or wherever the API's settings are listed) describe `HOST` and `ZILL_THIS_SERVER_HOST`.

## Acceptance criteria

1. **Unit tests:**
   - the new settings, with their defaults and refusals
   - `migrate` on an empty database, then again with nothing to apply
2. Lint, `tsc`, the unit tests and the build pass.
3. **The API e2e suite passes** without the deploy specs, which this task doesn't touch.
4. **A run outside the container:**
   - In the `dev` service, as a non-root user, run the built API with `HOST=127.0.0.1` and `ZILL_ANSIBLE_DIR` set.
   - `migrate` applies the migrations, `/health` answers, and `setup-token` prints a link.
   - Record the commands in Notes.

## Out of scope

- The installer (T-073).
- Any change to Docker mode's behaviour or images.

## Notes

### What I built

- **`HOST`** (`config.ts`, `main.ts`): the address the API listens on, an IP address. Unset or empty, the API calls `listen(port)` as before. Anything else stops startup and every CLI command: `Invalid configuration: HOST must be an IP address, such as 127.0.0.1`.
- **`ZILL_THIS_SERVER_HOST`** (`config.ts`): default `host.docker.internal`. It replaces the `THIS_SERVER_HOST` constant, which is removed. `ThisServerService` reads it from the config. An empty value, or one a server's host couldn't be (the `HOST` rule in `engine/ssh/rules.ts`, at most 253 characters), stops startup and the CLI: `Invalid configuration: ZILL_THIS_SERVER_HOST must be a host name or IP address`.
- **`node dist/cli.js migrate`** (`cli.ts`): applies pending migrations in one transaction, prints `Applied <name>` for each, or `No pending migrations`, and exits 0. A failure prints its message on stderr and exits 1, like the other commands. The image keeps its own `typeorm migration:run` command, unchanged.
- **Engine:** no code change. The audit below found nothing that assumes the container. The engine brief gets one paragraph that points to the new docs section.
- **Docs:**
  - `docs/api/README.md` gets "Running the API": the commands, every API setting, and what the engine needs from its process.
  - `.env.example` lists `HOST` and `ZILL_THIS_SERVER_HOST`, in a native-install section.
  - `domain-model.md`: This server's host comes from `ZILL_THIS_SERVER_HOST`.
- **Tests:**
  - `config.spec.ts`: 2 new, defaults and refusals
  - `src/cli.spec.ts`, new (3): it builds `dist/` and runs `migrate` against its own empty database, `zill_test_migrate`, which it creates and drops. First a refused setting, with nothing touched. Then every migration applied, with the `migrations` table and the tables checked. Then a second run with nothing to apply.
  - `this-server.e2e-spec.ts`: 1 new, adding This server with `ZILL_THIS_SERVER_HOST=127.0.0.1` gives host `127.0.0.1`

### Small decisions (mine)

- **`HOST` unset means Node's own default, not `0.0.0.0`.** Today `app.listen(port)` binds `::`, which takes IPv4 and IPv6, or `0.0.0.0` where IPv6 is missing. Passing `0.0.0.0` would quietly drop IPv6 inside the container. So Docker mode keeps exactly what it had, and `HOST=0.0.0.0` still means IPv4 only, on every interface.
- **`HOST` takes IP addresses only.** It is a bind address. A host name such as `localhost` could bind only `::1`.
- **An empty `HOST` counts as unset,** as an empty `PORT` already does. An empty `ZILL_THIS_SERVER_HOST` is refused, as the task asks.

### Criteria

`dc` is `docker compose -f compose.dev.yml`, compose project `t-072`, run from the worktree. As the owner's rule asks, only lint, `tsc` and the tests of what I had just changed ran while I built. The checks below ran once, at the end, on the stack started with `dc up -d --wait postgres redis testserver s3` (a fresh test server). Times are local (UTC+3), on 2026-12-10.

1. **Unit tests: pass.** `config.spec.ts` (12, 2 new), `cli.spec.ts` (3, new), and the new case in `this-server.e2e-spec.ts` all passed, in the runs below.
2. **Lint, `tsc`, unit tests and build: pass.**
   - `dc run --rm -T dev sh -c 'cd apps/api && pnpm lint && pnpm exec tsc --noEmit -p tsconfig.json && pnpm build'`: oxlint found 0 warnings and 0 errors in 181 files, then `tsc` and `nest build` passed. 21:54:24 to 21:54:37.
   - `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run src/ --exclude "**/instance-jobs.spec.ts" --exclude "**/backup-jobs.spec.ts" --exclude "**/server-bootstrap.spec.ts" --exclude "**/instance-configure.spec.ts" --exclude "**/node_modules/**"'`: **30 files, 159 tests passed.** 21:54:43 to 21:59:33, 4 min 50 s. 4 min 20 s of that was `ansible-runner.spec.ts` bootstrapping the fresh test server.
3. **API e2e: pass.** `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run test/'`: **15 files, 124 tests passed.** 21:59:52 to 22:00:55. No deploy spec lives in `test/`.
4. **The run outside the container image: pass.** 22:01:06 to 22:01:41.
   - **How:** `dc run --rm -T --user root dev bash /workspace/test-results/T-072/native-run.sh`, with `dist/` from criterion 2. The script is git-ignored, so these are its commands:
     - A system user with its own home: `useradd --system --create-home --home-dir /var/lib/zillsh --shell /usr/sbin/nologin zillsh` (uid 999, home 0700).
     - The Ansible project at `/opt/zillsh/ansible`, copied from `infra/ansible`, owned by `root:root` and not writable by `zillsh`. This shows that nothing writes there.
     - An env file like T-073's, `/etc/zillsh/zillsh.env`, mode 0640, `root:zillsh`. It holds `NODE_ENV=production` and `DATABASE_URL` (a fresh, empty database, `zill_native`). Then `REDIS_URL` (Redis database 2), `ZILL_SECRET_KEY` (the dev key), `ZILL_PUBLIC_URL`, `HOST=127.0.0.1` and `PORT=3000`. Then `ZILL_ANSIBLE_DIR=/opt/zillsh/ansible` and `ZILL_THIS_SERVER_HOST=127.0.0.1`. It was written with the shell's `printf`, so no value reached a command line.
     - Each command ran as systemd would start it: `setpriv --reuid=zillsh --regid=zillsh --init-groups env -i PATH=/opt/ansible/bin:/usr/local/bin:/usr/bin:/bin HOME=/var/lib/zillsh USER=zillsh LOGNAME=zillsh sh -c 'set -a; . /etc/zillsh/zillsh.env; set +a; exec "$@"' sh <command>`. The commands ran from `apps/api`.
   - **`node dist/cli.js migrate`:** printed `Applied …` for all 17 migrations, from `Accounts1796674874242` to `InstanceRestartRun1796911200000`. A second run printed `No pending migrations`.
   - **`node dist/main.js`,** with the engine's workers on:
     - `GET http://127.0.0.1:3000/health` answered `{"status":"ok"}` with 200.
     - The process ran as uid 999.
     - `/proc/net/tcp` showed one listening socket on port 3000, `0100007F:0BB8`, which is 127.0.0.1. The container's own address, `172.21.0.6:3000`, refused (curl exit 7).
   - **`node dist/cli.js setup-token`:** printed `http://zillsh.example.test/setup?token=<43 characters>`.
   - **`node dist/cli.js this-server-key --user root --host-key "<the test server's host key line>"`:** printed an `ssh-ed25519 … zill` line, so `ssh-keygen` ran in the temporary folder as `zillsh`. Then `--remove` passed.
   - **The engine, as `zillsh`, from `dist/`:**
     - `SshTools.generateKeyPair()` gave an Ed25519 pair.
     - `scanHostKey('testserver', 22)` read the recorded host key.
     - `SshExec.run(target, ['id', '-un'])` exited 0 with `ubuntu`.
     - `AnsibleRunner.run` of `server_bootstrap` against the test server passed: ok, exit 0, 27 s. The result came from the playbook's localhost task. The recap was `ok=33 changed=0 failed=0`, with no warnings.
   - **What it left behind:**
     - no `zill-*` folder in `/tmp`
     - in the home, `~/.ansible/tmp` and `~/.ansible/debug`, both 0700
     - 0 files written under `/opt/zillsh/ansible`
   - The script then dropped `zill_native` and flushed Redis database 2. Its output is in `test-results/T-072/native-run.log`, which is git-ignored.
   - `shellcheck` passed on the script.

Nothing failed, so nothing was rerun. The deploy specs did not run, as the coordinator asked.

### The engine's paths and programs, checked

| Where | What it writes or reads | Program | Works as a system user? |
|---|---|---|---|
| `AnsibleRunner.run` (`ansible/ansible-runner.ts`) | Writes `$TMPDIR` (else `/tmp`)`/zill-run-XXXXXX`, 0700: `id_key`, `known_hosts`, `inventory.yml` and `vars.json`, each 0600. Also `result.json`, which the playbook's localhost task writes 0600, and `cp/`, the SSH control sockets (`ANSIBLE_SSH_CONTROL_PATH_DIR`). It deletes the folder after every run | `ansible-playbook` from `PATH`, with cwd `ZILL_ANSIBLE_DIR`. It gets only `PATH` and `HOME`, plus fixed `LANG=C.UTF-8`, `PYTHONUNBUFFERED`, `ANSIBLE_NOCOLOR` and the control path | Yes |
| Ansible itself | Reads `ZILL_ANSIBLE_DIR` (`ansible.cfg`, `playbooks/`, `roles/`) and writes nothing there. Writes `~/.ansible/tmp`, for its own files and for the localhost "Write the result" tasks, and `~/.ansible/debug` | `ssh` from `PATH`. The localhost tasks run with the venv's own Python (`ansible_playbook_python`) | Yes, given a writable `HOME` |
| `SshTools.generateKeyPair` (`ssh/ssh-tools.ts`) | Writes `zill-ssh-XXXXXX` (0700) in the temporary folder: `key` and `key.pub`. Deleted after | `ssh-keygen`; env `PATH` and `HOME` | Yes |
| `SshTools.scanHostKey` | Nothing | `ssh-keyscan` | Yes |
| `sshFiles`, behind `SshExec.run` and `ShellSessions.open` (`ssh/ssh-files.ts`) | Writes `zill-ssh-XXXXXX` (0700): `id_key` and `known_hosts`, each 0600. Deleted after | `ssh` with `-i`, `UserKnownHostsFile`, `StrictHostKeyChecking=yes`, `IdentitiesOnly`, `BatchMode`, so it never writes `~/.ssh` | Yes. `ssh` needs the uid in `/etc/passwd`, which a system user has. `ShellSessions` (`ssh -tt`) uses the same files and options. It ran in `ssh-sessions.spec.ts`, but not as `zillsh` |
| `engine.config.ts` | `ZILL_ANSIBLE_DIR` must be an absolute path | | Yes |
| The rest of `src/` | No other absolute path outside tests: I searched for `/opt`, `/workspace`, `/keys`, `/app`, `/home`, `/var`, `/tmp` and `/etc`. Only `openapi.ts`, a dev tool, writes a file (`docs/api/openapi.json`) | | |

### What T-073 must set up for the API

- **The environment,** in `/etc/zillsh/zillsh.env` and the unit:
  - **`NODE_ENV=production`.** The image sets it, but T-073's deliverable 3 doesn't list it. Without it, production-only checks are off (webhook delivery's), and `ZILL_SETUP_TOKEN` isn't refused.
  - `DATABASE_URL`, `REDIS_URL`, `ZILL_SECRET_KEY` and `ZILL_PUBLIC_URL`
  - `HOST=127.0.0.1` and `PORT=<the API's port>`
  - `ZILL_ANSIBLE_DIR=/opt/zillsh/infra/ansible`
  - `ZILL_THIS_SERVER_HOST=127.0.0.1`
- **`PATH`** in the unit (`Environment=`): the venv's `bin` first, then wherever `node` is, then `/usr/bin:/bin` for `ssh`, `ssh-keygen` and `ssh-keyscan` (package `openssh-client`).
- **The user's home:** `useradd --system --create-home --home-dir /var/lib/zillsh --shell /usr/sbin/nologin zillsh` works.
  - Don't use `adduser --system`'s default `/nonexistent`: Ansible must write `~/.ansible/tmp`.
  - systemd sets `HOME` from `/etc/passwd` when `User=zillsh` is set.
  - With `ProtectHome=yes`, the home mustn't be under `/home`. With `ProtectSystem=strict`, add `ReadWritePaths=/var/lib/zillsh`, or use `StateDirectory=zillsh`.
- **The temporary folder:** leave `TMPDIR` unset. `PrivateTmp=yes` is fine. If `TMPDIR` is set, keep it short, under about 50 characters, because a run's SSH control sockets live there and a socket's path is limited to 107 bytes.
- **Directories and modes:**
  - `/opt/zillsh` must not be world-writable. Ansible ignores `ansible.cfg` in a world-writable cwd, which would lose `roles_path`, and every playbook would fail. It may be read-only to `zillsh` at run time, since nothing is written there.
  - `/etc/zillsh/zillsh.env`: 0640, `root:zillsh`.
- **The API's unit:**
  - `WorkingDirectory=/opt/zillsh/apps/api`
  - `ExecStartPre=<node> dist/cli.js migrate`
  - `ExecStart=<node> dist/main.js`
  - The API also applies pending migrations when it starts, so after `migrate` it finds none.
  - Nothing replaces Docker's `init: true`: systemd reaps the SSH processes Ansible leaves, and stops them with the unit.
- **The CLI as `zillsh`** (`setup-token`, `this-server-key`) needs the env file's values without them reaching a command line. Two ways work:
  - Source the file as `zillsh` (`sh -c 'set -a; . /etc/zillsh/zillsh.env; set +a; exec node dist/cli.js setup-token'`), as criterion 4 did.
  - Use `systemd-run --uid=zillsh -p EnvironmentFile=/etc/zillsh/zillsh.env --pipe --wait`.
  - Note that `runuser -u zillsh` keeps the caller's `HOME`. That doesn't matter for these commands.

### For the coordinator

- **ansible-core 2.22.1 needs Python 3.13 or later.** Its metadata says `Requires-Python: >=3.13`, which I read in the dev image. Ubuntu 24.04's `python3` is 3.12, so `pip install ansible-core==2.22.1` in a plain `python3 -m venv` fails on noble. Decision 0005 point 2 and T-073 deliverable 1 assume it works. T-073 needs a Python 3.13 or later on 24.04, for example a uv-managed CPython or the deadsnakes PPA, or a decision. T-073 should also check 26.04's `python3`.
- **`NODE_ENV=production`** is missing from T-073's env-file list (above).
