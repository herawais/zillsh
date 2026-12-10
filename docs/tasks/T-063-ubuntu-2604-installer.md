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
