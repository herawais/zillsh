---
id: T-034
title: SSH commands and shell sessions
area: engine
status: done
depends_on: []
---

# T-034: SSH commands and shell sessions

## Goal

The api can run a fixed command on a server and get its output, and open an interactive shell as an instance's own Linux user. Logs, caught mail, metrics and the web shell are built on this.

## Context

- [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)
- `src/engine/ssh/` (T-010) and the runner's run folder (T-005): the same key and host key handling
- [overview.md](../architecture/overview.md): Security rules

## Deliverables

- **`SshExec.run(server, command, { timeoutMs })`**: runs one command over SSH as the management user with the server's key and trusted host key, in a 0700 temporary folder deleted afterwards, and returns `{ exitCode, stdout, stderr }`. The command is an argument array sent as one quoted string; nothing from a user becomes part of it except values checked against a strict pattern (an instance id, a number).
- **`ShellSessions`**: `open(server, instanceId)` starts `ssh -tt` running a login shell as `zill_<id>` (through `sudo -iu zill_<id>`, never as root), and returns a session id. Output is buffered (the last 1 MB) and readable from an offset; `write(id, bytes)` sends input; `close(id)` ends it. Sessions end after 15 minutes without input or 2 hours in total, and when the API stops. At most 20 sessions at once.
- **Exports:** both through `EngineModule`, documented in the engine brief.

## Acceptance criteria

Tests in `src/engine/` prove each of these against the test server, and the API's tests and lint pass:

1. `SshExec` runs `uname -s` and returns `Linux`; a wrong host key fails; no files remain.
2. A shell session on a test instance user (create the user `zill_testshell` in the test) answers `whoami` with `zill_testshell`; `sudo -n true` fails inside it.
3. Output written before reading is still returned from offset 0; reading from the returned offset gives only new output.
4. An idle session is closed after its timeout (shortened in the test), and its process is gone.
5. An instance id that breaks the pattern is refused before any process starts.

## Out of scope

Endpoints (T-035), the dashboard (T-036).

## Notes

**Done.** All five acceptance criteria are proven by `src/engine/ssh/ssh-sessions.spec.ts` against the test server; the API's suite has 93 tests.

**Choices made here:**

- **One helper builds every SSH connection** (`ssh-files.ts`): the key and trusted host key in a 0700 folder, strict host key checking, no agent keys, batch mode, a 10-second connect timeout. It uses the same input rules as the runner.
- **Commands are argument arrays,** each argument single-quoted for the remote shell (a test proves `it's`, `$HOME` and `a b` arrive as single words).
- **Shells run `stty cols C rows R; exec sudo -iu zill_<id>`** under `ssh -tt`. The size is fixed when the shell opens: without a local pseudo-terminal library, a running shell cannot be resized. Instance ids must be 8 lowercase letters and digits before anything starts.
- **Output is kept per session** (the last 1 MB) and readable from an offset, or pushed to subscribers for an event stream. A closed session stays readable for a minute, so a reader sees that it ended.
- **Sessions live in the API process's memory,** consistent with the one-engine-process assumption.

**Outside my area:** the API brief's test command now starts `s3` as well, since T-030's tests need it.

**For the next agents:** T-035 builds the endpoints on `SshExec` and `ShellSessions`; the server's target comes from `Server` plus `SecretBox`, as in `PlaybookRuns`.

