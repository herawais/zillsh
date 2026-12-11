---
id: T-064
title: Managed servers on Ubuntu 26.04, and a bootstrap that explains sudo
area: ansible
status: todo
depends_on: [T-073]
---

# T-064: Managed servers on Ubuntu 26.04, and a bootstrap that explains sudo

## Goal

Zillsh bootstraps, deploys to, backs up and restores Ubuntu 26.04 servers as it does 24.04 ones, for every supported Odoo version, with PDF reports working. That includes "This server" on a Zillsh installed on 26.04.

The owner dropped this task on 2026-12-10 to start M12, and revived it on 2026-12-11. A native install on 26.04 offered "This server", and its bootstrap then stopped at "Zill supports Ubuntu 24.04".

Two small bootstrap fixes come with it:
- a clear message when the login user's sudo needs a password
- "Zillsh" instead of "Zill" in what the playbooks show users

## Context

- The roadmap's "Ubuntu 26.04 LTS" entry, with **what was found on a 26.04 test server on 2026-12-10:**
  - bootstrap worked
  - the jammy patched wkhtmltopdf installed, and Odoo 17.0's PDF report rendered its header and footer
  - Odoo 16.0, 17.0 and 18.0 deployed. 16.0 needed C flags to build reportlab 3.5.59 with GCC 15, which defaults to C23: `CFLAGS=-std=gnu17 -Wno-error=incompatible-pointer-types -Wno-error=int-conversion -Wno-error=implicit-function-declaration -Wno-error=implicit-int`. 19.0 wasn't tried.
  - Ubuntu 26.04 ships Postgres 18
  - the image's `sudo` is sudo-rs
- T-063's Notes: making `testserver` a 26.04 machine (`ZILL_TESTSERVER_UBUNTU=resolute-20261123` in `.env`, then `dc up -d --build --wait testserver`).
- `infra/ansible/roles/`:
  - `common`: `common_ubuntu_releases`
  - `odoo_deps`: build headers, wkhtmltopdf and the unit
  - `postgres`: Ubuntu's own Postgres, and since T-073 the `main` cluster it creates when missing
  - `nginx`, `uv`, `mailcatcher` and `backup`, with restore in `backup/tasks/restore.yml`
- `playbooks/server_bootstrap.yml`: the play uses `become: true`, so with a user whose sudo needs a password, "Gather facts about the server" fails with Ansible's raw "Module result deserialization failed … sudo: interactive authentication is required".
- `docs/architecture/server-layout.md` and `playbook-contract.md`, and open decision 1.
- The engine reads task names only to show the current step (`apps/api/src/modules/instances/current-step.ts`, `engine/processors/step-signal.ts`). Before renaming a task, check that no code or test matches its exact text.

## Deliverables

1. **`common_ubuntu_releases` gains `26.04`.** Every role works on both releases, choosing per release only where it must: package names, Postgres's version and its paths.
2. **Odoo 16.0's builds on 26.04** get the C flags above, only where they're needed. Every supported Odoo version deploys on both releases.
3. **wkhtmltopdf on 26.04:** keep the jammy patched build if it still installs and renders headers and footers. If it doesn't, stop and report to the coordinator. Don't fall back to Ubuntu's unpatched package on your own: that's the owner's call.
4. **Postgres:**
   - Ubuntu 26.04's own version, as on 24.04, which uses Ubuntu's 16. The server's facts report it.
   - Backups and restores work on it.
   - **A restore onto an older Postgres** than the backup's stops before changing anything, with a clear message naming both versions, instead of a raw `pg_restore` error. A backup taken on 26.04 doesn't restore onto a 24.04 server.
   - `server-layout.md` says so.
5. **Sudo, checked first.** Before anything that needs root, `server_bootstrap` checks without `become` whether the login user is root or has sudo without a password. If neither, it fails with:

   > The user `<user>` needs sudo without a password, or log in as root.

   A login that works stays as fast as today. Other playbooks may use the same check, if it costs nothing.
6. **"Zillsh" in what users see.** Play names, task names, `fail_msg` and `msg` texts say Zillsh, not Zill. Identifiers stay: `zill_*` variables, `/opt/zill`, `zill-odoo@`, the `zill` group and the `zill-*` vhosts.
7. **Docs:**
   - open decision 1, and the README's requirements: managed servers may run 24.04 or 26.04
   - the README's "Not on Ubuntu 26.04 yet" line under "This server" goes
   - `server-layout.md`: what differs by release
   - `playbook-contract.md`: the sudo check, if it changes what a playbook returns

## Acceptance criteria

Build everything first. Then run each check once, and record the commands, results and times in the Notes.

1. **`ansible-lint`** passes on the production profile.
2. **On a fresh 26.04 test server:**
   - `server_bootstrap` succeeds, twice, the second time with `changed=0`
   - the facts show 26.04 and Postgres 18
   - by hand with `run-on-testserver.sh`, Odoo 16.0, 18.0 and 19.0 each deploy and answer `/web/login` through Nginx, then are removed (17.0 is the deploy specs' version)
   - on Odoo 17.0, `wkhtmltopdf --version` says "with patched qt", and a report from `/report/pdf/…` starts with `%PDF`
3. **The API's deploy specs pass on that 26.04 test server, once,** unchanged:
   - `ansible-runner.spec.ts`
   - `server-bootstrap.spec.ts`
   - `instance-jobs.spec.ts`
   - `instance-configure.spec.ts`
   - `instance-restart.spec.ts`
   - `backup-jobs.spec.ts`, with `s3` up

   No browser suite.
4. **The sudo check, on the 24.04 test server, by hand:**
   - Create a user whose sudo needs a password, with an SSH key.
   - `server_bootstrap` as that user fails with the message above, before any other task.
   - As `ubuntu` it passes.
5. **On 24.04, the default:** `server-bootstrap.spec.ts` and `instance-jobs.spec.ts` pass once, so nothing regressed.

If a check fails, fix it and rerun only that check.

## Out of scope

- Upgrading a managed server from 24.04 to 26.04 in place.
- Moving instances between servers.
- Debian (a later roadmap item).

## Notes
