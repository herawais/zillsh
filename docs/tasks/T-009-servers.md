---
id: T-009
title: Servers, stored secrets and runs
area: api
status: done
depends_on: [T-008, T-010, T-012]
---

# T-009: Servers, stored secrets and runs

## Goal

A team adds a server, gets a public key to install on it, confirms the server's host key, and asks Zill to bootstrap it. The server's private key is stored encrypted, and every playbook execution is recorded as a run with its log.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md)
- [domain-model.md](../architecture/domain-model.md): Server
- [overview.md](../architecture/overview.md): flow "Add a server", Security rules
- `apps/api/src/engine/jobs.ts` and the SSH tools from T-010
- [open.md](../decisions/open.md): decisions 17 (server access) and 18 (secrets at rest)

## Deliverables

- **Secret encryption:** AES-256-GCM with a random nonce per value and a versioned format, keyed by `ZILL_SECRET_KEY` (base64 of 32 bytes, validated at startup in `src/config/`). It is a Nest provider exported by an api module, so the engine injects it and never reads the key itself. This is a contract: api writes it, engine reads it.
- **Facts are typed** in API responses as `{ ubuntuVersion, postgresVersion, nginxVersion, uvVersion }` (optional strings), mapped from the playbook's result. The dashboard reads them from `openapi.json`, never from the playbook contract.
- **Entities and a migration:**
  - `Server` as in the domain model, plus status `failed` and a `scannedHostKey` (offered by the server, not yet trusted).
  - `Run`: one playbook execution. Server, playbook, status (`queued`, `running`, `success`, `failed`), log text, result (JSON), created by, created, started and finished at.
- **Endpoints** under `/teams/:teamId/servers` (roles as in T-008: everyone reads, owners and admins change):

  | Method and path | Does |
  |---|---|
  | `GET /` | Lists servers with status |
  | `POST /` `{ name, host, port = 22, user }` | Generates a key pair with the engine's SSH tools, stores the private key encrypted, returns the server with its public key. Status `new` |
  | `GET /:serverId` | Status, public key, trusted host key fingerprint, facts, latest run summary. Never the private key |
  | `POST /:serverId/host-key/scan` | Reads the server's host key, stores it as `scannedHostKey`, returns its fingerprint |
  | `POST /:serverId/bootstrap` `{ fingerprint }` | If no host key is trusted yet, `fingerprint` must match `scannedHostKey` (409 otherwise), which then becomes the trusted host key. 409 while a run is queued or running. Creates a queued `Run`, enqueues `server.bootstrap` with ids only, sets status `bootstrapping`, returns 202 with the run |
  | `GET /:serverId/runs` and `GET /:serverId/runs/:runId` | Runs, newest first; one run includes its log |
  | `DELETE /:serverId` | 409 while a run is queued or running |

- **Deleting a team** (T-008) is refused with 409 while the team still has servers.
- **Input checks:** host is a host name or IP address, using the engine's shared rule (no leading `-`); user is a Linux user name; port is 1 to 65535; name is 1 to 64 characters.
- **Docs:** add `Run`, the `failed` status and `scannedHostKey` to `domain-model.md`. Regenerate `docs/api/openapi.json`.

## Acceptance criteria

End-to-end tests in `apps/api/test/` prove each of these, with the test server running and workers off (T-007's test setup), and the API's tests, lint and OpenAPI check pass:

1. Creating a server returns a public key. No response from any endpoint contains the private key, and the stored column does not contain `PRIVATE KEY`.
2. A value encrypted with one key cannot be decrypted with another. Starting the API without a valid `ZILL_SECRET_KEY` fails with a message naming it.
3. Scanning the test server returns the fingerprint of `ZILL_TESTSERVER_HOST_KEY`.
4. Bootstrapping with a wrong fingerprint gets 409. With the right one it gets 202, a queued run exists, and the job's data holds only `serverId` and `runId`.
5. A developer gets 200 on reads and 403 on every change; a user outside the team gets 404.
6. A second bootstrap or a delete while a run is queued gets 409.
7. A host such as `{{ lookup('pipe','id') }}`, `a b` or `-oProxyCommand=id` gets 400.
8. Deleting a team that still has a server gets 409.

## Out of scope

Processing the job (T-011), live streaming of logs (M2), rotating `ZILL_SECRET_KEY`.

## Notes

**Done.** All eight acceptance criteria were run and pass; the API's suite has 52 tests. With a 6-byte key, the API refuses to start: "Invalid configuration: ZILL_SECRET_KEY must be 32 bytes, base64-encoded".

**Choices made here:**

- **`SecretBox`** (`src/modules/secrets/`) is the encryption contract: `encrypt()` gives `v1.<nonce>.<tag>.<ciphertext>` (AES-256-GCM, 12-byte random nonce), and `decrypt()` throws on another key or any change. `SecretsModule` provides it from `ZILL_SECRET_KEY`, which is validated with the rest of the API config.
- **A team with servers cannot be deleted:** `servers.team_id` is `ON DELETE RESTRICT`, so the database refuses even under simultaneous requests, and `TeamsService.remove()` turns that into 409. Deleting a server deletes its runs.
- **Bootstrap locks the server row** while it checks for an active run and trusts the scanned host key. The job's id is the run's id, so it cannot be queued twice. If queuing fails after the run is saved, the run is marked failed with the reason, so nothing waits forever.
- **A host that cannot be read answers 422** with `HostKeyScanError`'s message, which names the host and port.
- **Facts are mapped** from the playbook's `snake_case` result to the typed `FactsDto`.
- **Re-bootstrapping a server whose host key is already trusted** needs no fingerprint.

**For the next agents:**

- **T-011:** the processor must set `Run.status`, `startedAt`, `finishedAt`, `log` and `result`, and `Server.status` and `facts` (the raw playbook result). Inject `SecretBox` from `SecretsModule` to decrypt `Server.privateKey`; the trusted key is `Server.hostKey`.
- **T-016:** `POST …/host-key/scan` returns `{ fingerprint }` or 422 with a message to show. `POST …/bootstrap` takes `{ fingerprint }` the first time and `{}` after that.

