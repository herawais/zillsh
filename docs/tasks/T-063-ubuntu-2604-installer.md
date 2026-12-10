---
id: T-063
title: Ubuntu 26.04 for the installer and the test images
area: platform
status: todo
depends_on: [T-062]
---

# T-063: Ubuntu 26.04 for the installer and the test images

## Goal

`install.sh` installs Zillsh on Ubuntu 26.04 LTS as it does on 24.04. The test server, and the installer test built on it, can run either release, so T-064 can prove the roles on 26.04 with the existing specs unchanged (owner's order, 2026-12-09; the roadmap's "Ubuntu 26.04 LTS", step 1).

## Context

- The roadmap's "Ubuntu 26.04 LTS" entry, and open decision 1 (24.04 only until now).
- `install.sh` (its release check near the top, and Docker's apt repository), `infra/docker/installer-test.sh` and `installer-test.Dockerfile` (T-051, T-055, T-056), with their Notes and the traps they hit.
- `infra/docker/testserver.Dockerfile` and the `testserver`, `installer-test` and `installer-test-jammy` services in `compose.dev.yml`.
- The Platform section of the root `AGENTS.md`: pin base images.

## Deliverables

1. **The test server's release can be chosen.**
   - `testserver.Dockerfile` takes its base image as a build argument.
   - `compose.dev.yml` passes `${ZILL_TESTSERVER_UBUNTU:-<the pinned noble tag>}`.
   - Document the pinned resolute (26.04) tag in `.env.example` and the root `AGENTS.md`'s Commands: setting it and rebuilding (`dc up -d --build testserver`) makes `testserver` a 26.04 machine. Each tag is pinned to a dated tag, as today.
   - The installer test builds on the test server image, so it follows the same choice.
   - Anything the image needs on 26.04 (package names, sshd) works on both releases.
2. **`install.sh` accepts 24.04 and 26.04,** and still refuses every other release with a clear message (22.04 must still be refused).
   - Check that Docker's apt repository publishes packages for 26.04 (`resolute`) for amd64 and arm64.
   - If it doesn't, stop and report to the coordinator, with what you found, before working around it.
3. **The installer test on 26.04.**
   - The full installer test passes with the test server on 26.04.
   - The refusal case uses the new message.
   - Name in the Notes any case that needed a change for 26.04, and why.
4. **Docs:**
   - The README's requirements say Ubuntu 24.04 or 26.04 for Zillsh itself. Managed servers stay 24.04 until T-064.
   - Open decision 1 says the installer takes both releases.

## Acceptance criteria

1. **The full installer test passes twice in a row,** in two separate full runs, each with shellcheck, with timings in the Notes:
   - once with the test server on 24.04, the default
   - once on 26.04
2. **A 26.04 test server:**
   - With `ZILL_TESTSERVER_UBUNTU` set to the resolute tag, `dc up -d --build --wait testserver` starts a healthy test server.
   - `/etc/os-release` says 26.04.
   - The Ansible ping from the root `AGENTS.md` succeeds against it.
3. `dc config` passes for both compose files.

## Out of scope

- The Ansible roles on 26.04 (T-064). `server_bootstrap` still refuses a 26.04 server after this task.
- Installing without Docker.

## Notes

### What was done

- **The test server's release** (`infra/docker/testserver.Dockerfile`, `compose.dev.yml`):
  - The Dockerfile starts `ARG UBUNTU_TAG=noble-20261120.1`, then `FROM ubuntu:${UBUNTU_TAG}`.
  - `compose.dev.yml` passes `UBUNTU_TAG: ${ZILL_TESTSERVER_UBUNTU:-noble-20261120.1}`. The variable holds the tag only; the image is always `ubuntu`.
  - The Dockerfile repeats the default because BuildKit otherwise warns on every build (`InvalidDefaultArgInFrom`: an unset argument leaves `FROM` empty). Compose always passes the value.
  - **The 26.04 tag is `resolute-20261123`,** the newest dated resolute tag on Docker Hub. It was published on 2026-12-03, the same day as `noble-20261120.1`, for amd64 and arm64.
  - **On 26.04 the image also installs `sudo-rs`,** because on a real 26.04 server `sudo` is sudo-rs:
    - `sudo-rs` is in the `server-minimal` and `cloud-minimal` tasks.
    - Its alternative outranks the original's, `sudo.ws`, at priority 40.
    - Without it, the test server would run the original sudo, and T-064 would never exercise what real servers run.
    - On 24.04 nothing changes: `sudo` only, `/usr/bin/sudo`.
  - The other packages (`systemd`, `systemd-sysv`, `openssh-server`, `sudo`, `python3`, `curl`) and the sshd drop-in work unchanged on both releases.
- **The installer test follows the choice.**
  - `installer-test` is built `FROM testserver` (`additional_contexts: service:testserver`), so `ZILL_TESTSERVER_UBUNTU` picks its release too.
  - The driver now prints the release on its first line, for example `install.sh from …, on Ubuntu 26.04.1 LTS`. It reads the release with `docker run` on the image compose just built. A first try with `compose run` rebuilt the image and printed the build into that line; fixed in `78bd9be`.
  - The comments in `installer-test.Dockerfile` and `compose.dev.yml` no longer say 24.04.
- **`install.sh`** accepts `ID=ubuntu` with `VERSION_ID` 24.04 or 26.04. Anything else stops, before any change, with "Zillsh installs on Ubuntu 24.04 and 26.04 only, and this is Ubuntu 22.04.5 LTS. Nothing was changed." Docker's apt line already used `$VERSION_CODENAME`, so on 26.04 it is `resolute` with no other change.
- **Docker's apt repository publishes resolute.** `dists/resolute/stable/binary-{amd64,arm64}/Packages`, read 2026-12-10:

  | Package | resolute amd64 | resolute arm64 | noble, both |
  |---|---|---|---|
  | docker-ce, docker-ce-cli | 5:29.10.1-1~ubuntu.26.04~resolute | the same | 5:29.10.1-1~ubuntu.24.04~noble |
  | containerd.io | 2.4.2-4~ubuntu.26.04~resolute | the same | 2.4.2-4 |
  | docker-buildx-plugin | 0.39.1-1~ubuntu.26.04~resolute | the same | 0.39.1-1 |
  | docker-compose-plugin | 5.8.1-1~ubuntu.26.04~resolute | the same | 5.8.1-1 |

  The `Release` file lists amd64, arm64, armhf, s390x and ppc64el, dated 2026-12-09. No workaround was needed.
- **Docs:**
  - `.env.example` documents `ZILL_TESTSERVER_UBUNTU=resolute-20261123`, commented out.
  - The root `AGENTS.md`'s Commands gain "The test server's release" and the rebuild command.
  - The README:
    - the installer takes Ubuntu 24.04 or 26.04
    - managed servers run 24.04 for now
    - "This server": on a 26.04 machine, its bootstrap stops at the release check until then
  - Open decision 1: the installer takes 24.04 and 26.04; managed servers stay 24.04 until T-064.

### Cases that needed a change for 26.04

- **Case 8** (another host) checks the new message. That holds on any release.
- **Case 16** ("This server"): its bootstrap can't reach Ready on 26.04, because `common` refuses the release: "Zill supports Ubuntu 24.04; this server runs Ubuntu 26.04."
  - The case now reads `common_ubuntu_releases` from `infra/ansible/roles/common/defaults/main.yml` at the tested ref, and the container's `VERSION_ID`.
  - **Release listed:** it expects Ready and checks that Nginx and native Postgres run, as before.
  - **Release not listed:** it expects `failed` and that message in the run's log, and skips the Nginx and Postgres check.
  - Everything else in the case runs unchanged on 26.04, including the later runs, `--no-this-server` and `PermitRootLogin no`.
  - The refusal also proves that root's SSH login with the `from=` key works on 26.04: the run gathered facts, then stopped at the assert.
  - **Once T-064 adds `"26.04"`,** case 16 expects Ready on 26.04 with no change to the driver. T-064 is the ansible area and can't edit the driver.
- **No other case needed a change.** Nginx, certbot, `python3-certbot-nginx`, git, openssl and iproute2 install under the same names on 26.04 (cases 6, 13 and 14).

### Evidence

All runs were on this Mac's Docker Desktop: **arm64** (Apple Silicon), 6 CPUs. The amd64 packages are confirmed in the repository (above), but no amd64 machine ran the installer.

1. **Criterion 1: the full installer test, twice, at `78bd9be`.** Each run is `infra/docker/installer-test.sh` with no arguments: cases 9, 3, 8, 1, 2, 4, 5, 6, 7 and 10 to 16, case 9 being shellcheck on both scripts and `compose.prod.yml config`.
   - **26.04** (`ZILL_TESTSERVER_UBUNTU=resolute-20261123`): **114 checks, all passed**, 16 min 12 s (06:18:17 to 06:34:29 UTC). The first line reads "on Ubuntu 26.04.1 LTS".
   - **24.04, the default** (variable unset): **114 checks, all passed**, 21 min 26 s (06:40:33 to 07:01:59 UTC). The first line reads "on Ubuntu 24.04.5 LTS".

   | Case | 26.04 | 24.04 |
   |---|---|---|
   | 9 (shellcheck, compose config) | 1 s | 1 s |
   | 3 (without Docker) | 9 s | 11 s |
   | 8 (jammy refused, with the new message) | 1 s | 0 s |
   | 1 (cold: Docker install and both image builds) | 215 s | 203 s |
   | 2, 4, 5 | 53, 50, 47 s | 52, 52, 49 s |
   | 6 (Nginx), 7 (Caddy) | 83, 93 s | 64, 93 s |
   | 10 to 15 | 52, 50, 46, 63, 102, 44 s | 52, 50, 48, 70, 110, 50 s |
   | 16 ("This server") | 59 s: the bootstrap failed after about 5 s with the release refusal, as expected | 375 s: the bootstrap reached Ready after about 290 s |

   - **The 24.04 run takes about 5 minutes longer** because of case 16's real bootstrap.
   - **Case 1's install on 26.04:** prerequisites 13 s, Docker from Docker's repository 15 s, then pulls and builds until 209 s. On 24.04: 15 s, 13 s, then until 198 s.
   - **An earlier full 24.04 run** (00:42:54 to 00:58:22 UTC, also 114 of 114) used the same install.sh and cases. Only the driver's first line changed afterwards. I reran it at `78bd9be` above, so both counted runs use the final driver.
2. **Runs that don't count:** the Mac slept during them. They are named here because their output looks like failures.
   - **26.04, from 00:58 UTC:** the lid was closed on battery at 01:04:39 UTC ("Clamshell Sleep" in `pmset -g log`). Docker's VM then ran only in the Mac's short dark wakes, every ~16 minutes. Case 6 passed, but in 1120 s. I stopped the run during case 7.
   - **26.04, from 05:09 UTC:** the lid was closed again from 05:13:34 to 06:17:23 UTC.
     - Case 4 failed 4 checks: curl gave `000`, and the image build timed out ("net/http: timeout awaiting response headers" on `registry-1.docker.io`).
     - Case 5's `up` then failed and ended the run.
     - The chained 24.04 run failed at once: `lookup auth.docker.io: no such host`, during a dark wake.
   - **Since then,** the driver runs under macOS's `caffeinate -i`, so the Mac doesn't idle to sleep mid-run. The log shows it "Idle Sleep" 5 s after the 26.04 run ended (06:34:34 UTC), and no sleep during either counted run.
   - Before those runs, a smoke run of cases 1 and 16 alone on 26.04 passed: 141 s and 53 s.
3. **Criterion 2:** with `ZILL_TESTSERVER_UBUNTU=resolute-20261123`, `dc up -d --build --wait testserver`:
   - exits 0 and the container is `healthy`. Building the 26.04 layers took 18 s; on the final commit, with them cached, 5 s.
   - `/etc/os-release`: `PRETTY_NAME="Ubuntu 26.04.1 LTS"`, `VERSION_ID="26.04"`, `VERSION_CODENAME=resolute`
   - the Ansible ping from `AGENTS.md`: `testserver | SUCCESS`, `"ping": "pong"`
   - `-b -m command -a 'id -un'`, which goes through sudo-rs, gives `root`

   The default rebuilt the same way gives 24.04.5 LTS, `running`, and the ping succeeds.
4. **Criterion 3:** `dc config -q` exits 0 with the variable unset, set to the resolute tag, and with `--profile installer-test`. `compose.prod.yml config -q` exits 0 with and without `--profile caddy`. `dc config` shows `UBUNTU_TAG: noble-20261120.1` by default and `resolute-20261123` when set.
5. **shellcheck 0.10.0** passes on `install.sh` and `installer-test.sh`, alone and in case 9 of both runs.

### For T-064

- **Making the test server 26.04:** put `ZILL_TESTSERVER_UBUNTU=resolute-20261123` in the worktree's `.env` (or the environment), then run `dc up -d --build --wait testserver`. To go back, remove the line and run the same command. A rebuild recreates the container, so the test server starts empty.
- **What 26.04.1 looks like in that image** (`resolute-20261123`):
  - **Python:** `/usr/bin/python3` is **3.14.4**. ansible-core 2.22.1 discovers `/usr/bin/python3.14` and warns about interpreter discovery. It warns on 24.04 too, about `python3.12`.
  - **sudo is sudo-rs 0.2.13** (`/usr/lib/cargo/bin/sudo`), as on a real 26.04 server. Ansible `become` to root, and to an unprivileged user once `acl` is installed (`odoo_deps` installs it), both work through it.
    - Without `acl`, becoming an unprivileged user fails with "chmod: invalid operator", from Ansible's fallback when setfacl is missing.
    - The engine's `sudo -n systemctl …` (metrics) and `sudo -iu zill_<id>` (web shell) weren't tried under sudo-rs here. T-064's suite will.
  - **coreutils are uutils** (`rust-coreutils` 0.10.0): `ls` is `/usr/lib/cargo/bin/coreutils/ls`. install.sh's `stat -c`, `sha256sum`, `install` and `mktemp` behaved in every case. A role's shell task using unusual coreutils options may not.
  - **systemd 259.9.** In the container, `systemd-modules-load.service` fails, so `systemctl is-system-running` says `degraded` (`running` on 24.04).
    - The cause: systemd ships `/etc/modules-load.d/modules.conf → ../modules`, and `/etc/modules` comes from `kmod`, which the minimal image lacks.
    - A real server has kmod. The healthchecks accept `degraded`, and nothing in `apps/` or `infra/ansible/` reads that state, so I left the image alone.
  - **OpenSSH 10.2p1.**
    - `ssh.socket` activation, as on 24.04, plus systemd-ssh-generator's `sshd-unix-local.socket`.
    - Host keys (rsa, ecdsa, ed25519) are generated when the package installs. Drop-ins in `sshd_config.d` work.
    - `sshd -T` still needs `/run/sshd`.
  - **Docker:** the same versions as noble (table above). Installed and ran in all 16 cases.
  - **`server_bootstrap`'s refusal** reads "Zill supports Ubuntu 24.04; this server runs Ubuntu 26.04." Under the naming rule, people read "Zillsh", if T-064 touches that line anyway.

### Other notes

- **Case 1 warns on both releases** "Adding this server in the dashboard is left off: sshd -T can't read SSH's settings: Unable to load host key: /keys/ssh_host_ed25519_key".
  - The test image's sshd drop-in points at `/keys`, which `installer-test` doesn't mount. Case 16 replaces that drop-in (`real_ssh`).
  - This was already so before this task, and it isn't a 26.04 difference.
- **Used the default** of open decision 1 as the task states it: managed servers stay 24.04 here. Its line now says the installer takes both.
- **Cleanup:** my `t-063` Compose project, including the `installer-test` profile and its volumes, is taken down with `down -v`. The owner's `zill` stack was never touched.
