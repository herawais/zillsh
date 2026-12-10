---
id: T-064
title: Managed servers on Ubuntu 26.04
area: ansible
status: todo
depends_on: [T-063]
---

# T-064: Managed servers on Ubuntu 26.04

## Goal

Zillsh bootstraps, deploys to, backs up and restores Ubuntu 26.04 servers as it does 24.04 ones, for every supported Odoo version, with PDF reports working. M11 ends here, when every deploy spec and the full browser suite pass against a 26.04 test server (the roadmap's "Ubuntu 26.04 LTS", step 2).

## Context

- The roadmap's "Ubuntu 26.04 LTS" entry. **wkhtmltopdf is the riskiest part:** the patched builds exist only for jammy, which 24.04 already uses, and the project is archived.
- T-063's Notes: how to make `testserver` a 26.04 machine (`ZILL_TESTSERVER_UBUNTU` and a rebuild).
- `infra/ansible/roles/`:
  - `common`: `common_ubuntu_releases`
  - `odoo_deps`: build headers, wkhtmltopdf and the unit
  - `postgres`: Ubuntu's own Postgres version
  - `nginx`, `uv`, `mailcatcher` and `backup`
- `docs/architecture/server-layout.md` and `playbook-contract.md`, and open decision 1.

## Deliverables

1. **`common_ubuntu_releases` gains `26.04`.** Every role works on both releases, choosing per release only where it must: package names, Postgres's version and its paths.
2. **wkhtmltopdf on 26.04,** working for Odoo's PDF reports, headers and footers included, which need the patched Qt.
   - First try the jammy patched build that 24.04 uses.
   - If its dependencies don't install on 26.04, look for another trustworthy patched build.
   - **If none works,** stop and report to the coordinator with what you tried. Don't fall back to Ubuntu's unpatched package on your own: that is the owner's call.
3. **Postgres:** Ubuntu 26.04's own version, as on 24.04, which uses Ubuntu's 16.
   - The server's facts report it.
   - Backups and restores work on it.
   - Note in `server-layout.md` that a backup restores onto the same or a newer Postgres, not an older one. A backup taken on 26.04 won't restore onto a 24.04 server.
4. **Docs:**
   - Open decision 1 and the README: managed servers may run 24.04 or 26.04.
   - `server-layout.md`: anything that differs by release.

## Acceptance criteria

All against a 26.04 test server (T-063). Record the commands, results and timings in the Notes.

1. **`server_bootstrap` succeeds,** and the server's facts show 26.04 and its Postgres version.
2. **Each supported Odoo version deploys once:** 16.0, 17.0, 18.0 and 19.0, each answering `/web/login` through Nginx. Then they're removed.
3. **PDF reports on Odoo 17.0:** rendering a report gives a valid PDF with its header and footer. Evidence:
   - `wkhtmltopdf --version` says "with patched qt"
   - a report fetched from `/report/pdf/…` starts with `%PDF`
4. **The API's full suite passes,** every deploy spec included (instances, settings, stages and backups), unchanged, with the test server on 26.04. Lint, `tsc` and the build pass too.
5. **Milestone end: the full browser suite passes in one run** with the test server on 26.04, with its time in the Notes.
6. **On 24.04, the default,** `ansible-lint` passes and `instance-jobs` still passes, so nothing regressed there.

## Out of scope

- Upgrading a managed server from 24.04 to 26.04 in place.
- Moving instances between servers.

## Notes

**Dropped by the owner on 2026-12-10,** to start M12 ([decision 0004](../decisions/0004-instances-first.md)). An agent got partway, and its branch was deleted unmerged. What it found is in the roadmap's "Ubuntu 26.04 LTS" entry. The status stays `todo` until the owner brings it back.
