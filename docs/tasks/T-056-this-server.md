---
id: T-056
title: Add the server Zillsh runs on ("This server")
area: api
status: done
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

### What was done

- **API** (`apps/api/src/modules/servers/`):
  - **`ThisServerKey`**, table `this_server_key`: a single row (`id` is 1, enforced by a check). It holds the SSH user, SSH port, the private key encrypted with `SecretBox`, the public key and the trusted host key.
  - **`servers.this_server`**, a flag. A partial unique index, `UQ_servers_this_server`, keeps it true on one server at most, across all teams. Migration `ThisServer1796824484572`.
  - **`node dist/cli.js this-server-key --user root --host-key "<line>" [--port 22]`** (`src/cli.ts`, `this-server-key.ts`):
    - generates a key pair, stores the private key only encrypted, and upserts the row
    - keeps the host key's type and key, dropping its comment, after checking that the key really is of that type
    - prints the public key, and nothing else, on stdout
    - **a second run replaces the key.** A server a team already added gets the new key in the same transaction, so it stays reachable once the installer replaces the line.
    - `--remove` deletes the row
    - errors print the message alone and exit 1; wrong usage exits 2
  - **`GET /teams/:teamId/this-server`** returns `{ available }`:
    - `available` is true when the row exists and this team doesn't manage this server yet
    - `taken: true` is added when another team manages it, without naming that team
    - for the team that manages it, `available` is false: there's nothing to add
  - **`POST /teams/:teamId/this-server`** `{ name }`, for owners and admins:
    - nothing prepared: 404
    - managed by a team already: 409, "Another team already manages this server" (or "Your team …"). A race ends on the unique index, as 409 too.
    - otherwise it creates a normal Server: host `host.docker.internal`, the row's user and port, a copy of its encrypted key, the host key trusted, `thisServer: true`. Then it queues the bootstrap through `ServersService.bootstrap`, and returns the `ServerDto` with its queued run (201).
  - **Deleting** stays the normal delete, so it frees the server for any team.
  - **`ServerDto.thisServer`** (boolean), for the server's page. Added at the coordinator's request after the first hand-off.
  - `docs/api/openapi.json` and the web client are regenerated. The domain model gains the flag and the `ThisServerKey` row.
- **`compose.prod.yml`:**
  - the API gets `extra_hosts: [host.docker.internal:host-gateway]`
  - the default network is pinned to `${ZILL_SUBNET:-172.30.86.0/24}`
  - `.env.example` documents `ZILL_SUBNET` and `ZILL_THIS_SERVER`
- **`install.sh`:**
  - **The question:** "Allow adding this server in the Zillsh dashboard? [Y/n]", after the domain, proxy and email (or address) questions. Before it, three lines say what it does and the trade-off. Flags: `--this-server` and `--no-this-server`.
  - **Saved** as `ZILL_THIS_SERVER=yes|no` in `.env`, a settings line like T-055's. A later run keeps it; flags, or "Change them?", change it. Old installs without the line count as no.
  - **Left off, with the reason in a warning** (`check_this_server`), when:
    - Zillsh uses Caddy: "Caddy holds ports 80 and 443 here, which the Odoo sites' Nginx needs", with how to switch (`--proxy nginx --this-server`). `--proxy caddy` together with `--this-server` stops before changing anything.
    - `sshd` is missing, or `/etc/ssh/ssh_host_ed25519_key.pub` is missing, or `sshd -T` fails
    - `sshd -T` shows `permitrootlogin` other than `yes`, `prohibit-password` or `without-password`. That covers `no` and `forced-commands-only`, and the warning names the value.
    - `sshd -T` shows `pubkeyauthentication no`, or an `authorizedkeysfile` that leaves out root's `.ssh/authorized_keys`
    
    It reads SSH's settings and changes none of them. The only thing it creates is `/run/sshd` when missing, because `sshd -T` refuses to run without it: SSH's runtime directory, which systemd makes when SSH starts. On Ubuntu 24.04 with socket activation, it doesn't exist until the first SSH login after boot. Interactively, the question isn't asked when the option is blocked.
  - **When on,** after Zillsh is up (`setup_this_server`):
    1. it reads the subnet of `zill-prod_default` with `docker network inspect`, so `from=` matches the real network even with a `ZILL_SUBNET` override
    2. it reads the port from `sshd -T`
    3. it runs `compose exec -T api node dist/cli.js this-server-key --user root --port <port> --host-key "<type key>"`, with the type and key from `/etc/ssh/ssh_host_ed25519_key.pub`. stdout is the public key; stderr goes to the log.
    4. it rewrites root's `authorized_keys` without any line ending in ` zillsh-this-server`, then appends `from="<subnet>" ssh-ed25519 … zillsh-this-server`, with mode 0600, through a temporary file and `mv`
    5. it says the key works from the subnet only, and where the option is in the dashboard
  - **When turned off,** if it was on or a Zillsh line exists: it removes the line, then runs `this-server-key --remove`.
- **Dashboard** (`apps/web/`):
  - **Add server** (`add-server.tsx`): the page asks `GET /this-server` on the server. When `available`, it starts with a "Which server" `FormSection` holding shadcn's radio group (added with the shadcn CLI) as two choice cards:
    - **This server (where Zillsh runs):** a "This server" section with only a Name field and the trade-off in one sentence, "An Odoo instance that escapes its Linux user here could reach Zillsh and the SSH keys of your other servers." The footer reads Cancel, then "Add server". Submitting opens the server's page, its bootstrap queued.
    - **Another server:** today's form and steps, unchanged, so the e2e helpers still work.
    - **Taken:** "This server" is disabled and reads "Managed by another team. Only one team at a time can manage it." "Another server" is chosen.
    - **Not prepared, or this team manages it already:** today's form alone.
  - The page keeps the Form template: `PageHeader`, then one column of `FormSection`s at most 720 px wide, then the `FormFooter`.
  - **The server's page** (`server-view.tsx`), when `ServerDto.thisServer` is true:
    - the header's meta reads "This server (where Zillsh runs) · root" instead of `root@host.docker.internal:22`
    - the Connection card keeps the trusted host key line, and shows the public key read-only, for reference
    - in place of the command that installs the key, it says "Zillsh's installer installed this key on the machine Zillsh runs on."
- **Docs:**
  - README: the question, the flags table, and a "This server" part: what the installer does, one team at a time, not with Caddy, root must be able to log in with a key, the trade-off, and coexisting with bootstrap.
  - `server-layout.md` gains the one line.

### Choices

- **The key is generated as every server's key is,** with `SshTools.generateKeyPair()` in the API container: `ssh-keygen` in a 0700 temporary directory, removed at once, then stored only encrypted. The installer never handles the private key, and no plaintext key file is left anywhere. I didn't write an in-process OpenSSH key encoder just to skip that temporary file. The engine already writes the decrypted key to a 0600 temporary file for every Ansible run.
- **Every installer run with the option on replaces the key** (criterion 2's "a second run replaces the key"). The CLI updates the added server's copy in the same transaction, which case 16 checks. Without that, every upgrade would have left an added server unreachable.
- **`--port`** is an addition to the command the task names. The installer passes sshd's own port, so a server whose SSH listens on another port works.
- **The subnet:** `172.30.86.0/24`. It's not AWS's default VPC, `172.31.0.0/16`, nor Hetzner Cloud's gateway 172.31.1.1. It's also outside the 10.0.0.0/8 ranges that VPCs use (GCP's auto mode is 10.128.0.0/9). Docker hands out 172.30.0.0/16 only to a host's 14th network, and then skips the part already in use.
- **Upgrading an existing install:** compose recreates the network when its configuration changes. On Compose v5.1.3, a project created without a subnet, then brought up with it pinned, logged "Network … Created" and got `172.30.86.0/24`. The installer test installs the current Compose.
- **`available` is false for the team that manages it.** The task defines `taken` only for other teams. Offering the choice to the team that already has it would only lead to a 409.
- **Not done here:** the roadmap item moving to done. The roadmap is the owner's, and the task says it moves when merged.

### Evidence

1. **API e2e, `test/this-server.e2e-spec.ts`: 10 tests pass.**
   - unavailable: `{ available: false }`, POST 404
   - the command: one line matching `^ssh-ed25519 … zill\n$`, empty stderr, exit 0. The row holds `ssh_user root`, `port 22`, the public key, and the host key without its comment. `private_key` is `v1.<nonce>.<tag>.<data>`, holds no `PRIVATE KEY`, and decrypts to an OpenSSH private key. A second run gives another key, still one row. `--host-key 'not a key'` exits 1 with "Invalid host key", without touching the row.
   - a team adds it: 201 with `host.docker.internal`, root, port 22, `bootstrapping`, `thisServer: true`, the host key's fingerprint, and the latest run `server_bootstrap` queued. Job `server.bootstrap` is on the queue under the run's id, with `{ serverId, runId }`. The server row holds the same encrypted key as the prepared row, and `this_server` is true.
   - a second team: `{ available: true, taken: true }`, POST 409 "Another team already manages this server", with no team name in the body. The first team's second POST is 409 too.
   - a developer's POST: 403
   - an outsider's GET and POST on the team: 404
   - a later run of the command: the added server's `publicKey` and stored key are the new ones
   - after deleting (its queued run marked failed first, since no worker runs in tests): both teams `{ available: true }`, the other team adds it (201), the first sees it taken
   - `--remove`: no row, `{ available: false }`, POST 404
   - no response body holds any of the private keys, encrypted or plain, nor any of their lines, nor `PRIVATE KEY`
2. **The command, live on the dev stack:** `dc exec -T api node apps/api/dist/cli.js this-server-key --user root --host-key "$(cat /keys/ssh_host_ed25519_key.pub)"` printed one line, `ssh-ed25519 AAAA… zill`, and exited 0. The table then held: `root|22`, `private_key` starting `v1.` with 4 dot-separated parts and no `PRIVATE KEY`, the public key, and the host key without its comment. The second run is in the spec above, and in case 16 against the production image.
3. **Installer test, case 16 alone** (`infra/docker/installer-test.sh 16`): **25 checks, all passed, 598 s** (on this worktree's empty image cache, so including both image builds).
   - `--this-server --yes` on a fresh container whose SSH is set up as on a real Ubuntu server (the image's drop-in removed, `ssh.socket` started):
     - exits 0, and says root accepts the key from 172.30.86.0/24 only
     - one Zillsh line, `from="172.30.86.0/24" ssh-ed25519 … zillsh-this-server`, and `ZILL_THIS_SERVER=yes`
   - Through the API on 127.0.0.1:3000, with the account and team "Ops":
     - `GET this-server` gives `{"available":true}`
     - `POST` gives `host.docker.internal`, root, port 22, bootstrapping
     - **the bootstrap reached Ready after about 235 s, on the test container itself**
   - Then:
     - Zillsh's containers are all still healthy (`api postgres redis web`, each `healthy`)
     - `http://<address>:3000/login` answers 200
     - Nginx is active, and `pg_lsclusters` shows the native cluster online
     - still exactly one Zillsh line
   - **A later `--yes` run:** exits 0, one line with a new key, and the added server's `publicKey` is that key
   - **`--no-this-server --yes`:** no Zillsh line, `{"available":false}`, `ZILL_THIS_SERVER=no`
   - **With `PermitRootLogin no` in a drop-in, `--this-server --yes`:** exits 0, warns "left off: sshd -T shows permitrootlogin no, so root cannot log in with a key", no line, `/etc/ssh`'s hashes unchanged, `ZILL_THIS_SERVER` stays no
   - **The full run, all 16 cases in one sequence** (`infra/docker/installer-test.sh`, install.sh at `0368198`): **114 checks, all passed** (89 for cases 1 to 15, and 25 for case 16), in 21.5 min (15:58:29 to 16:19:58 UTC):

     | Case | Time |
     |---|---|
     | 9, 3, 8 | 1 s, 11 s, 0 s |
     | 1 (cold: Docker install and both image builds) | 222 s |
     | 2, 4, 5, 6, 7 | 52, 68, 72, 73, 98 s |
     | 10 to 15 | 50, 56, 48, 73, 108, 60 s |
     | **16** | **293 s**: the install takes 41 s on the warm cache, and the bootstrap reaches Ready in about 230 s |

   - **An earlier full run (commit `ce1a099`) failed 9 checks, all in case 16. The cause was DNS in the test container, not the installer.** Cases 1 to 15 passed (89 checks).
     - The bootstrap ended as failed after about 200 s.
     - All three later runs then stopped at their first image build with `lookup registry-1.docker.io on 127.0.0.11:53: no such host`. 127.0.0.11 is Docker's resolver in the test container. "no such host" means it answered without an address: the Mac's upstream DNS failed, for at least the 4 minutes until the last run.
     - The test then removed the container, so the bootstrap's log was gone. Case 16 now saves it to `case16.log.bootstrap`, with a `getent hosts` check, whenever the bootstrap doesn't reach Ready (commit `0368198`).
     - **Reran case 16 alone, with a DNS probe in the container every 10 s:** 25/25 checks passed, 248 s, with the bootstrap Ready in about 185 s, and every probe resolved.
     - **Then the full run above,** with the same probe every 15 s: 84 probes resolved. The only miss was between two cases, when no container was running.
   - That first run of case 16 alone also printed "Changing the settings" though nothing changed. Fixed afterwards (commit `ce1a099`): the check now runs before the comparison with the saved settings. In the full run, that step no longer prints it.
4. **Checks:**
   - **Web:** lint exit 0, with the layout import rule on; 48 files and 175 unit tests pass. 7 of them are new:
     - in `add-server.test.tsx`: not prepared, the two choices, adding, the API's refusal, choosing another server, taken
     - in `server-view.test.tsx`: this server's page shows the new meta, no `root@host.docker.internal`, the trusted host key, the read-only public key and the installer's line, and neither the install command nor "Run the command on"

     The build succeeds, and `tsc` exits 0. These checks were rerun after the server page change.
   - **API, after adding `thisServer`:** oxlint 0 warnings, `tsc` exits 0. `this-server.e2e-spec` (10) and `servers.e2e-spec` (7, which now also checks `thisServer: false` on a normal server) pass. `openapi.json` and the web client are regenerated. No installer rerun: neither `install.sh` nor the image's command changed.
   - **API:** oxlint 0 warnings and 0 errors; `tsc` exits 0.
   - **API suite without the three deploy specs:** 35 files and 179 tests pass in 84 s. It was the second run. The first, on a brand-new test server, had the known single failure that T-048, T-049 and T-052 describe: `devtools.e2e-spec` "caught mail" ran before `server-bootstrap.spec` had installed Mailpit.
   - **shellcheck** passes on `install.sh` and `installer-test.sh`.
5. **Screenshots** (git-ignored, `apps/web/test-results/this-server/`), taken on the dev stack with this server prepared:
   - `choices-this-server.png`: both choices, this server chosen, its form with the trade-off
   - `choices-another-server.png`: "Another server" chosen, today's form
   - `taken.png`: a second team's page, where "This server" says it's managed by another team
   - `added.png`: the server's page after adding it through the form, in the new state. The meta reads "This server (where Zillsh runs) · root". Connection shows the trusted host key, the read-only public key and "Zillsh's installer installed this key on the machine Zillsh runs on." On the dev stack, `host.docker.internal` is the Mac, with no SSH, so its bootstrap shows unreachable. Case 16 shows Ready on a real host.

### For later (proposed, not done)

- **sshd listening on one address only** (`ListenAddress 10.0.0.5`) isn't detected. `host.docker.internal` is Docker's bridge address, so the bootstrap would end as unreachable. Rare on a VPS.
- **The roadmap item** moves to done when the owner merges.

### Cleanup

My `api-t-056` project, including the `installer-test` profile, is taken down with `down -v`. The owner's `zill` stack was never touched. The screenshots stay in the worktree, git-ignored.

