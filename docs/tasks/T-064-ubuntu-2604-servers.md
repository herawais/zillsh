---
id: T-064
title: Managed servers on Ubuntu 26.04, and a bootstrap that explains sudo
area: ansible
status: done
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

### What was built

- **Ubuntu 26.04** (`roles/common/defaults/main.yml`): `common_ubuntu_releases: ["24.04", "26.04"]`, kept on one line because the installer test's case 16 greps it.
  - No role needed another per-release choice. The package names are the same on both releases, and Postgres's version and paths already come from Ubuntu's `postgresql` package (`dpkg-query`, then `/etc/postgresql/<version>/main`).
  - wkhtmltopdf stays the jammy patched build: it installs on 26.04 and renders headers and footers (criterion 2).
- **Odoo 16.0's C flags** (`roles/odoo_instance`):
  - `odoo_instance_build_cflags` maps an Odoo version to a GCC major version and its flags. Only 16.0 has an entry: GCC 15, and the flags from the 2026-12-10 findings.
  - `tasks/settings.yml` reads `gcc -dumpversion` only for a version in that map, then gives the pip block `CFLAGS` when GCC is 15 or newer.
  - So 17.0 to 19.0 run no new task, and 16.0 on 24.04 (GCC 13) builds as before. `settings.yml` serves `instance_deploy` and `instance_configure` alike.
- **The sudo check** (`playbooks/server_bootstrap.yml`), right after the result-file check:
  - "Check the login user can act as root": `raw` with `become: false`, running `id -un && { [ "$(id -u)" -eq 0 ] || sudo -n true; }`.
  - "Check the login user is root or has sudo without a password": an `assert` whose message is "The user <user> needs sudo without a password, or log in as root.", the user being the first line `id -un` printed.
  - The engine's `runError` takes it from the assert's `msg`. An unreachable host still fails at the first task that connects, the raw one, with exit code 4.
- **The restore's Postgres check** (`roles/backup`), before "Create a database for the backup", the restore's first change:
  - `files/dump_versions.py` reads the first 4 KB of `database.dump` with `rclone cat --count`, parses pg_dump's custom-format header (as `ReadHead` in PostgreSQL's `pg_backup_archiver.c` does), and prints the server and pg_dump versions it names as JSON. It prints `{}` for a header that names none.
  - "Read this server's Postgres version" (`SHOW server_version_num`, as `postgres`).
  - "Check this server's Postgres can restore the backup" refuses when the newer of the two versions' majors is above the server's: "The backup comes from Postgres 18, and this server runs Postgres 16, which cannot restore it. Restore it onto a server with Postgres 18 or newer."
- **Zillsh in what users see:**
  - the play "Bootstrap a Zillsh-managed server", the task "Create Zillsh's directories"
  - the messages "Zillsh supports Ubuntu 24.04 and 26.04; this server runs …" and "Zillsh installs rclone / Mailpit / wkhtmltopdf on …"
  - the comments of `server_bootstrap.yml` and the nginx role
  - Before renaming, I grepped `apps/`, `docs/`, `infra/docker/` and `install.sh` for each old text: nothing in `apps/` matches. `installer-test.sh` greps "this server runs Ubuntu <version>", which the new message keeps.
  - Left as they were, per the roadmap's T-054 follow-up: the templates ("Managed by Zill" in the unit files, the instance's Nginx site, `rclone.conf`, "(Zill)" in the units' descriptions) and the test fixtures, whose commit is pinned.
- **Docs:**
  - `server-layout.md`: the sudo check under Access, a "By Ubuntu release" section, wkhtmltopdf on both releases, and under Backups the rule that a backup restores onto the same Postgres or a newer one.
  - `playbook-contract.md`: the bootstrap's first check and its message (no result field changes), the result's 26.04 values, and the restore's new check.
  - Open decision 1 and the README: managed servers run 24.04 or 26.04. The "Not on Ubuntu 26.04 yet" line is gone.

### Criteria

All runs on this Mac's Docker Desktop (arm64), project `t-064`, times in UTC on 2026-12-11. `run-on-testserver.sh` is `dc run --rm -T dev infra/ansible/run-on-testserver.sh`. The variables of the hand runs were in files outside the repository, with no repositories attached (`zill_repositories: []`) and a generated admin password.

1. **`ansible-lint`:** `dc run --rm -T dev ansible-lint infra/ansible`, about 07:38, after the last change to `infra/ansible`: "Passed: 0 failure(s), 0 warning(s) in 55 files processed of 63 encountered. Last profile that met the validation criteria was 'production'."
2. **A fresh 26.04 test server** (`ZILL_TESTSERVER_UBUNTU=resolute-20261123`, `dc up -d --build --wait testserver s3`, 07:43:50 to 07:43:55: Ubuntu 26.04.1 LTS, sudo-rs 0.2.13):
   - **`server_bootstrap`, first run:** 07:44:03 to 07:46:51, 168 s, exit 0, `ok=56 changed=32 failed=0`.
   - **Second run:** 07:46:57 to 07:47:14, 17 s, exit 0, `ok=37 changed=0 skipped=17`.
   - **Its facts:** `ubuntu_version` 26.04 and `postgres_version` 18, with nginx 1.28.3, uv 0.13.13, Python 3.10.22 and 3.12.16, wkhtmltopdf 0.12.6.1, Mailpit 1.34.1 and rclone 1.76.0.
   - **Odoo 16.0:** deployed 07:58:30 to 08:06:13, 463 s, exit 0, `ok=48 changed=21`.
     - "Read the C compiler's version" gave `15`. The running pip process had the `CFLAGS` above in its environment, and pip built `reportlab-3.5.59-cp310-cp310-linux_aarch64.whl`.
     - `/web/login` through Nginx, with `Host: v16.t064.zill.test` from the `dev` service: 200, 4107 bytes, with its login form.
     - Removed in 6 s.
   - **Odoo 18.0:** deployed 08:06:37 to 08:14:58, 501 s, `ok=47 changed=21`. `/web/login` gave 200, 4296 bytes. Removed in 4 s.
   - **Odoo 19.0:** deployed 08:15:11 to 08:22:42, 451 s, `ok=47 changed=21`. `/web/login` gave 200, 5421 bytes. Removed in 5 s.
   - Each removal left no user, home or site behind. The checks ran from 08:06:24, 08:15:06 and 08:22:54.
   - **Odoo 17.0 and PDF reports:** deployed 07:47:28 to 07:56:34, 546 s, `ok=47 changed=22`.
     - `wkhtmltopdf --version` says `wkhtmltopdf 0.12.6.1 (with patched qt)`.
     - Logged in as admin through Nginx, `/report/pdf/base.report_irmodulereference/37` (module `base`) gave 200, `application/pdf`, 193,115 bytes, starting `%PDF-1.4`.
     - wkhtmltopdf logged "network error: HostNotFoundError" for that render. It fetches the report's styles from `web.base.url`, and `*.zill.test` resolves nowhere in development; 24.04 behaves the same.
     - With `report.url` set to `http://127.0.0.1:8117`, the same report gave 262,049 bytes with no error: 66 pages, Creator wkhtmltopdf 0.12.6.1, Producer Qt 4.8.7. `pdftotext` read the header "2026-12-11 07:57 … My Company … 1 / 66".
     - `/report/pdf/web.preview_externalreport/1`, the external layout, gave the header "My Company" and the footer "Page: 1 / 1". So the jammy patched build installs and renders headers and footers on 26.04. (`poppler-utils` was installed on that test server for this only.)
   - **A backup and a restore on Postgres 18,** by hand on the same 17.0 instance:
     - `instance_backup` to `t064/resolute/t064v17a` in `s3`: 5 s, `database_bytes` 1,126,427.
     - `instance_restore` of it, with `-v`: 8 s, exit 0, `ok=32 changed=14`.
     - `dump_versions.py` printed `{"server": "18.7 (Ubuntu 18.7-0ubuntu0.26.04.1)", "pg_dump": "18.7 (Ubuntu 18.7-0ubuntu0.26.04.1)"}`, the server said `180007`, and "Check this server's Postgres can restore the backup" passed.
     - The backup stayed in `s3` for the 24.04 check below. The instance was removed in 5 s.
3. **The six deploy specs, on a fresh 26.04 test server with `s3`:**
   - The server was recreated after criterion 2's (`dc rm -sf testserver`, then `dc up -d --wait testserver s3`), so the specs' own bootstrap was its first.
   - `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run <the six files>'`, 08:23:25 to 08:56:46, 2001 s, exit 0: **Test Files 6 passed (6), Tests 24 passed (24).**
   - In the order vitest chose:

     | File | Tests | Time |
     |---|---|---|
     | `instance-jobs.spec.ts` | 1 | 1082 s |
     | `backup-jobs.spec.ts` | 4 | 321 s |
     | `instance-configure.spec.ts` | 1 | 552 s |
     | `ansible-runner.spec.ts` | 8 | 20.6 s |
     | `server-bootstrap.spec.ts` | 5 | 17.0 s |
     | `instance-restart.spec.ts` | 5 | 5 ms |
   - **The engine's own sudo under sudo-rs,** at 08:36 during that run, as `ubuntu` over SSH on instance `x1dndxbe` from instance-jobs (none of the six specs runs these):
     - the metrics' `sudo -n systemctl list-units 'zill-odoo@*'` then `systemctl show`: exit 0, with `MemoryCurrent` and `CPUUsageNSec`
     - the Log tab's `sudo -n journalctl -u zill-odoo@x1dndxbe.service`: exit 0
     - the web shell's `stty cols 80 rows 24; exec sudo -iu zill_x1dndxbe` in a pseudo-terminal: the prompt `zill_x1dndxbe@testserver:~$` in `/opt/zill/instances/x1dndxbe`
4. **The sudo check on 24.04,** on a fresh 24.04 test server (the `.env` line removed, `dc up -d --build --wait testserver`, 08:57:09 to 08:57:16: Ubuntu 24.04.5 LTS, `/usr/bin/sudo`):
   - **The user:** `pwsudo` was created in the `sudo` group with a random password and the dev key in `~/.ssh/authorized_keys`. `sudo -l -U pwsudo` shows `(ALL : ALL) ALL`, and `sudo -n true` as `pwsudo` says "sudo: a password is required".
   - **As `pwsudo`** (`run-on-testserver.sh server_bootstrap -e ansible_user=pwsudo`), 08:57:30: exit 2 after about 1 s, container start included.
     - Recap `ok=2 failed=1`. Only the result-file check, which runs locally, and "Check the login user can act as root" ran before it.
     - The failure: `fatal: [testserver]: FAILED! => {… "msg": "The user pwsudo needs sudo without a password, or log in as root."}`
   - **As `ubuntu`,** 08:57:41 to 09:00:18: 157 s, exit 0, `ok=56 changed=32`, both checks `ok`. The facts show 24.04 and Postgres 16.
   - **The same on sudo-rs,** checked last, at 09:19:00, on a 26.04 test server built for it (`resolute-20261123`, sudo-rs 0.2.13-0ubuntu1.3), with `pwsudo` made the same way.
     - `sudo -n true` as `pwsudo` says "sudo: interactive authentication is required", the owner's raw error.
     - The bootstrap as `pwsudo`: exit 2, `ok=2 failed=1`, with the same message.
5. **On 24.04,** the same server after criterion 4: `dc run --rm -T dev sh -c 'cd apps/api && pnpm exec vitest run src/engine/processors/server-bootstrap.spec.ts src/engine/processors/instance-jobs.spec.ts'`, 09:00:25 to 09:12:16, 711 s, exit 0.
   - **Test Files 2 passed (2), Tests 6 passed (6).**
   - `instance-jobs.spec.ts`: 1 test, 687 s. `server-bootstrap.spec.ts`: 5 tests, 19.5 s.

**The restore onto an older Postgres** (deliverable 4, not a numbered criterion), on that 24.04 server after criterion 5:

- **Setup:** Odoo 17.0 was deployed by hand as `t064v17a`: 09:12:39 to 09:18:02, 323 s.
- **Its own backup,** `t064/noble/t064v17a`: backed up in 4 s and restored onto it in 9 s, exit 0. `dump_versions.py` printed `16.16 (Ubuntu 16.16-0ubuntu0.24.04.1)` twice, the server said `160016`, and the check passed.
- **The 26.04 backup** `t064/resolute/t064v17a` (Postgres 18.7), restored onto it at 09:18:34: exit 2 in 4 s, recap `ok=16 changed=3 failed=1`.
  - It stopped at "Check this server's Postgres can restore the backup" with "The backup comes from Postgres 18, and this server runs Postgres 16, which cannot restore it. Restore it onto a server with Postgres 18 or newer."
  - Then only the `always` cleanup ran: the credentials removed, and nothing to drop or delete.
- **Nothing changed:**
  - before and after, the instance's database had the same oid (27508), its filestore the same inode, and Odoo the same main PID, never stopped
  - no `_restore` or `_old` database or folder appeared, and no credentials stayed in `/run`
  - `/web/login` still gave 200
  - The 3 changes were the run's own credentials folder in `/run`, written and removed.

### Versions on Ubuntu 26.04

From the test server image `resolute-20261123`, Ubuntu 26.04.1 LTS, arm64:

| What | Version |
|---|---|
| Postgres | `postgresql` 18+290ubuntu1, `postgresql-18` 18.7-0ubuntu0.26.04.1. `pg_lsclusters`: 18/main on 5432, data in `/var/lib/postgresql/18/main`. `SHOW server_version`: 18.7 (Ubuntu 18.7-0ubuntu0.26.04.1) |
| wkhtmltopdf | `wkhtmltox` 1:0.12.6.1-3.jammy, "wkhtmltopdf 0.12.6.1 (with patched qt)", Qt 4.8.7 in the PDFs it writes |
| GCC | `gcc` 4:15.2.0-5ubuntu1, `gcc -dumpversion` 15 |
| sudo | sudo-rs 0.2.13-0ubuntu1.3 |
| Nginx | 1.28.3-2ubuntu1.14 |
| System Python | 3.14.4 |

On 24.04.5 the bootstrap reported Postgres 16 and Nginx 1.24.0.

### Small decisions

1. **The sudo message has no backticks:** "The user pwsudo needs sudo without a password, or log in as root." I read the task's backticks as Markdown around the placeholder; no other playbook message quotes a name.
2. **How the check runs:**
   - `raw`: it needs no Python and no become, and opens the SSH connection the next tasks reuse.
   - `sudo -n true`, rather than Ansible's exact `sudo -H -S -n -u root /bin/sh -c …`. A sudoers rule allowing `true` but not a shell would pass the check and still fail at "Gather facts".
   - The user named is the server's own `id -un`, falling back to `ansible_user`.
3. **Only `server_bootstrap` runs the check.** The other playbooks run on bootstrapped servers, and the check would add a task to every deploy's log, so it isn't free.
4. **The C flags key on GCC's version, not the release.** `instance_deploy` and `instance_configure` gather no facts. Gathering them would cost about a second on every version; reading GCC costs one command, and only on 16.0. The threshold is GCC 15, as the brief says. GCC 14 would need the four `-Wno-error` flags too, but no supported release has it.
5. **The backup's Postgres is the newer of the two versions in its header:** the server it was dumped from and the pg_dump that dumped it. Zillsh's own backups name the same major twice. A header that names no version (archives older than format 1.10, or a file that isn't a dump) passes, and `pg_restore` decides as before.
6. **The restore refusal's wording:** "The backup comes from Postgres 18, and this server runs Postgres 16, which cannot restore it. Restore it onto a server with Postgres 18 or newer." It names both versions and what to do, in the style of the existing "The backup holds a database of Odoo …" check.
7. **The release refusal joins the releases with "and":** "Zillsh supports Ubuntu 24.04 and 26.04; this server runs Ubuntu 22.04." Before, they were joined with a comma.
8. **Comments in the YAML** (`server_bootstrap.yml`, the nginx role) also say Zillsh. Templates don't (see above).
9. **The deploy specs ran on their own fresh 26.04 server,** recreated after criterion 2's, since the brief asks for a fresh one; the task file says "that server". Their bootstrap was the engine's first on it.
10. **Odoo 16.0 was deployed with `-v`,** to read GCC's version and the build's output in the log.

### Follow-ups

- **The installer test's case 16 on 26.04** ("This server") should now reach Ready with no change to its driver: `roles_take` reads `"26.04"` in `common_ubuntu_releases`. It's the platform area's test and wasn't run here.
- **Backups could record their Postgres version** in `instance_backup`'s result, beside `odoo_version`. The api could then refuse a restore before queueing it, with the roadmap's "Backups record their Odoo version". That needs the api and a contract field.
- **The restore from 24.04 to 26.04** (Postgres 16 into 18) wasn't run here. It's the direction Postgres supports, and the check allows it.
- **For the web area:** on 26.04 the instance's login shell prints systemd's OSC 3008 context sequences (`/etc/profile.d` from systemd 259) with every prompt, and "'unknown': unknown terminal type." on logout when TERM is unset. xterm.js should ignore unknown OSC sequences, but the web shell's own spec has not run on 26.04.
- **PDF reports in development** need `report.url` (or a resolvable `web.base.url`) for their styles, on both releases, since `zill.test` resolves nowhere. Real servers with real host names don't.
- **Cleanup:** my `t-064` Compose project is taken down with `down -v`, and the `ZILL_TESTSERVER_UBUNTU` line is out of the worktree's `.env`. The owner's `zill` stack was never touched.
