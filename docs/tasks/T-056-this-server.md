---
id: T-056
title: Add the server Zillsh runs on ("This server")
area: api
status: todo
depends_on: [T-055]
---

# T-056: Add the server Zillsh runs on ("This server")

## Goal

On a single VPS, Zillsh can manage the machine it's installed on. "Add server" offers **This server (where Zillsh runs)**: pick it, name it, and bootstrap starts. There's no IP to type, no key to paste and no fingerprint to compare (owner, 2026-12-09; the roadmap's "Add the server Zillsh runs on").

## Context

- The roadmap's "Add the server Zillsh runs on", with its proposals and trade-offs.
- `install.sh` and `infra/docker/installer-test.sh` (T-051, T-055), and `compose.prod.yml`.
- `apps/api/src/modules/servers/`: how a server, its SSH key (stored encrypted) and its trusted host key are created and bootstrapped.
- T-049's `src/cli.ts`, where a new command goes.
- `apps/web/src/components/add-server.tsx`, the kit, and the web brief's layout rules.
- `docs/architecture/server-layout.md`: `/opt/zill` belongs to managed servers. Zillsh's install is in `/opt/zillsh`.

The owner allows this task to edit outside the api area: `install.sh`, the installer test, `compose.prod.yml`, `.env.example`, the README and `apps/web/`.

## Deliverables

1. **The installer prepares access** (Docker mode).
   - A new question, "Allow adding this server in the Zillsh dashboard? [Y/n]", with flags `--this-server` and `--no-this-server`. A later run can turn it on, as T-055's settings changes allow.
   - It isn't offered with Caddy, which would clash with the Odoo sites' Nginx on ports 80 and 443. The installer says why.
   - When on, the installer runs a new API command, `node dist/cli.js this-server-key --user root --host-key "<line>"`:
     - It generates an SSH key pair. The private key is stored only encrypted, in a single row: no plaintext key on disk, ever.
     - It records the given host key as trusted.
     - It prints the public key.
     - The installer reads the host key from `/etc/ssh/ssh_host_ed25519_key.pub`. It runs as root on this machine, so that's the real key.
   - The installer adds the public key to root's `authorized_keys` with a `from="<subnet>"` option. That subnet is the Zillsh compose network's, which `compose.prod.yml` now pins (overridable in `.env`, and chosen to avoid AWS's default 172.31.0.0/16). The key is replaced, not added again, on later runs.
   - Turning it off removes that key line and the row.
   - If `sshd -T` shows `permitrootlogin no`, the installer leaves the option off, says why, and changes nothing in SSH's settings. Zillsh never changes a server's SSH settings.
2. **`compose.prod.yml`:** the API gets `extra_hosts: ["host.docker.internal:host-gateway"]`, and the network gets its pinned subnet.
3. **API:**
   - **`GET /teams/:teamId/this-server`** returns `{ available }`, plus `taken: true` when another team already manages it, without naming that team.
   - **`POST /teams/:teamId/this-server`** takes `{ name }` and is for owners and admins, as adding a server is:
     - It creates a normal Server with host `host.docker.internal`, the stored user, a copy of the stored key (still encrypted) and the host key already trusted. It's marked as this server.
     - Then it queues the bootstrap, as a normal server's does.
     - A second team gets 409. With nothing prepared, the answer is 404.
   - **Deleting the server** frees it for any team.
   - **Never** returned: the private key. Every query stays scoped to the team.
   - `openapi.json` regenerated; the domain model notes the new row and flag.
4. **Dashboard:**
   - When `available`, the Add server page starts with two choices: **This server (where Zillsh runs)** and **Another server** (today's form).
   - "This server" asks only for a name. It shows the trade-off in one sentence: an Odoo instance that escapes its Linux user here could reach Zillsh and the SSH keys of your other servers.
   - Submitting opens the server's page with its bootstrap running. A taken server shows that it's managed by another team.
   - Built only from the kit. Unit tests cover the states, and `layout.spec` still passes.
5. **Docs:**
   - The README describes the option.
   - The roadmap item moves to done when merged.
   - `server-layout.md` gets one line: the Zillsh host can also be a managed server, with `/opt/zillsh` beside `/opt/zill`.

## Acceptance criteria

1. **API e2e** (`test/this-server.e2e-spec.ts`):
   - unavailable is 404 and `available: false`
   - prepared, a team adds it: a server with the trusted host key and bootstrap queued
   - a second team gets 409, and `taken` is true for it
   - after deleting, another team can add it
   - developers get 403
   - the private key appears in no response
   - another team's id gets 404
2. **The command:** it prints one public-key line. The table holds the private key only encrypted, as `SecretBox` output. A second run replaces the key.
3. **The installer test**, a new case: install with `--this-server --yes`, create the account and a team, add this server through the API, and wait for bootstrap to reach **Ready** on the test container itself. Then check:
   - Zillsh's containers are all still healthy
   - the dashboard still answers on its port
   - Nginx and native Postgres are running
   - root's `authorized_keys` holds exactly one Zillsh line, with `from=`

   The existing cases still pass in one full run.
4. **Checks:**
   - Web: lint, unit tests, build and `tsc`.
   - API: lint, `tsc`, and the suite without the deploy specs. No engine change; bootstrap is reused as is.
   - shellcheck passes.
5. Screenshots of the Add server page with both choices, and with "taken", are saved and named in the Notes.

## Out of scope

- Deploying Odoo onto this server in the test. Bootstrap reaching Ready proves Zillsh and a managed server coexist on one machine. Deploys are already proven on normal servers.
- Sharing ports 80 and 443 with Zillsh behind Caddy.
- Running this server under a user other than root.

## Notes
