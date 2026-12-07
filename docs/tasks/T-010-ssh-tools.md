---
id: T-010
title: SSH tools and the bootstrap job contract
area: engine
status: done
depends_on: []
---

# T-010: SSH tools and the bootstrap job contract

## Goal

The api can generate a key pair for a new server and read a server's host key, without ever spawning a process itself. `jobs.ts`, the contract for background work, gets its first job.

## Context

- [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)
- `apps/api/src/engine/ansible/ansible-runner.ts`: the input rules to reuse
- [open.md](../decisions/open.md): decision 17 (server access)

## Deliverables

- **SSH tools**, provided by `EngineModule`:
  - `generateKeyPair()` returns an Ed25519 `{ privateKey, publicKey }`: the private key in OpenSSH format, the public key as one `authorized_keys` line ending in the comment `zill`. Any temporary files live in a 0700 folder that is deleted afterwards.
  - `scanHostKey(host, port)` returns `{ hostKey, fingerprint }` for the server's Ed25519 host key, with a 10-second timeout. It fails with a clear message when the server cannot be reached or has no Ed25519 key.
  - `fingerprint(hostKey)` returns the same `SHA256:…` text as `ssh-keygen -lf`.
  - Host, port and host key use the runner's input rules, moved to one shared place so there is a single definition. **The host rule also forbids a leading `-`**, so a host can never be read as an option by `ssh`, `ssh-keyscan` or `ansible-playbook`. Where a tool accepts it, pass `--` before the host as well.
  - The SSH tools and `AnsibleRunner` are exported by `EngineModule` for the api to use. This is a contract: engine writes it, api reads it.
- **`jobs.ts`:** the job name `server.bootstrap` and its payload `{ serverId: string; runId: string }`. Payloads carry ids, never secrets.

## Acceptance criteria

Tests in `src/engine/` prove each of these, with the test server running, and the API's tests and lint pass:

1. A generated private key yields its public key (`ssh-keygen -y`), and no temporary files remain.
2. `scanHostKey('testserver', 22)` returns the key in `ZILL_TESTSERVER_HOST_KEY`, and its fingerprint matches `ssh-keygen -lf`.
3. An unreachable host fails within 15 seconds with a readable message.
4. A host or port that breaks the input rules, including `-oProxyCommand=id`, is refused before any process starts, by both the SSH tools and the runner.
5. The runner's existing tests still pass with the shared input rules.

## Out of scope

The processor (T-011), entities, storing keys.

## Notes

**Done.** All five acceptance criteria were run and pass; the API's suite has 34 tests.

**Choices made here:**

- **Keys come from `ssh-keygen`,** run with an argument array in a 0700 temporary folder, rather than from `node:crypto`. Node cannot write OpenSSH's private key format, and `ssh-keygen` is in both the dev and production images.
- **Host keys come from `ssh-keyscan -t ed25519 -T 10 -p <port> -- <host>`,** with the process killed after 15 seconds as a backstop. Failures throw `HostKeyScanError`, whose message is safe to show users: it names the host and port and quotes `ssh-keyscan`'s reason.
- **`fingerprint()` is computed in code**, matching `ssh-keygen -lf` (checked by a test).
- **The shared rules live in `src/engine/ssh/rules.ts`:** `HOST` (no leading `-`), `SSH_USER`, `HOST_KEY`, `isPort()` and `assert…()` helpers. The runner now uses them too.

**For the next agents:**

- **T-009:** validate DTOs with `HOST` and `SSH_USER` from `rules.ts`, and catch `HostKeyScanError` from `scanHostKey()` to answer with its message (it is not a server error). Inject `SshTools` from `EngineModule`.
- **T-011:** the job name and payload are `SERVER_BOOTSTRAP` and `ServerBootstrapJob` in `jobs.ts`.

