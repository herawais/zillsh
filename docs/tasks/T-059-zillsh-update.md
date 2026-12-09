---
id: T-059
title: Installs on released images, and `zillsh update`
area: platform
status: todo
depends_on: [T-057, T-058]
---

# T-059: Installs on released images, and `zillsh update`

## Goal

New installs take the latest release's images instead of building, and `sudo zillsh update` moves an install to a newer release safely: back up, pull, restart, check health, and say how to go back ([decision 0003](../decisions/0003-versions-and-updates.md), points 3 to 5). M9 ends here.

## Context

- [Decision 0003](../decisions/0003-versions-and-updates.md).
- `install.sh`, `infra/docker/installer-test.sh` and their Notes in T-051 and T-055, including the traps the test hit.
- T-057's images and version labels, and T-058's `/health` version.

## Deliverables

1. **`compose.prod.yml` uses images.**
   - The API and dashboard run `ghcr.io/herawais/zillsh-{api,web}:${ZILLSH_VERSION}`.
   - A `compose.build.yml` override keeps building from source, for the edge channel and for development.
2. **The installer's channel and version.**
   - **By default** it installs the latest release: it asks GitHub's `releases/latest` (one more outside request; the README says so). It clones the repository at that tag, for the compose file, the Caddyfile and the `zillsh` command, then pulls the images.
   - `--version vX.Y.Z` picks a release, including prereleases.
   - `--channel edge` follows `main` and builds with `compose.build.yml`, as today.
   - `.env` records `ZILLSH_VERSION` and `ZILLSH_CHANNEL`.
   - Existing installs from before M9 have no `ZILLSH_VERSION`, and become `stable` on their next run.
3. **The `zillsh` command,** a bash script in the repository that the installer links as `/usr/local/bin/zillsh`. It must run as root.
   - `zillsh version`: the running version, the channel and the latest release.
   - `zillsh status`: the containers' health and the public address.
   - `zillsh setup-link`: a fresh setup link while no account exists.
   - `zillsh update [--version vX.Y.Z]`:
     1. Stop if already up to date, unless `--version` asks for something else.
     2. Back up Zillsh's database with `pg_dump` inside the Postgres container, to `/opt/zillsh/backups/zillsh-<old version>-<UTC time>.sql.gz` (root only). Keep the newest 5.
     3. Fetch the release's code and set `ZILLSH_VERSION`.
     4. `docker compose pull`, then `up -d --wait`. Migrations run as the API starts.
     5. Check that `/health` reports the new version.
     6. **On failure,** print exactly how to go back: the previous version, plus the backup file and the restore command. Then exit non-zero.
   - **Downgrades** are refused unless `--force-downgrade` is given, and that prints the restore note.
   - On the edge channel, `zillsh update` pulls `main` and rebuilds.
4. **Test doubles in the installer test,** for test only and never in a real install:
   - **A local registry** (a pinned `registry` image) in the test network.
   - **Two releases built from the checkout,** `0.0.1` and `0.0.2`, with their versions set and pushed to it.
   - **A releases stub** answering `releases/latest`.
   - **Overrides:** the registry, the releases URL and the repository's tag source can be overridden through documented test-only variables.
5. **Docs:**
   - The README's Install section describes channels, `--version`, the `zillsh` command and updating.
   - `docs/releasing.md` gets a line on how updates find a release.

## Acceptance criteria

1. **New installer cases,** each in a fresh container:
   - **A stable install:** it takes the stub's latest (`0.0.1`) from the local registry. `zillsh version` and `/health` say `0.0.1`, and nothing is built.
   - **`zillsh update` to `0.0.2`:**
     - a backup file exists, root only, gzip
     - `/health` says `0.0.2`
     - `.env` secrets unchanged
     - the account created before still signs in
   - **Already up to date:** `zillsh update` says so and changes nothing.
   - **A failing update** (a broken image for a `0.0.3`): it exits non-zero, prints the go-back steps with the backup's path, and following them restores `0.0.2` with the data.
   - **The downgrade guard:** a downgrade is refused without `--force-downgrade`.
   - **`--channel edge`:** it builds from source, and `zillsh update` pulls and rebuilds.
   - **A pre-M9 install:** an install made by the current `main` installer, with no `ZILLSH_VERSION`, updates to `0.0.2` with its data kept.
2. **All earlier cases** still pass in one full run, with timings, together with shellcheck and both compose files' config checks.
3. **The real release, the milestone's end:** the coordinator and the owner tag `v0.9.0`. Then:
   - the workflow publishes it
   - a fresh install on the owner's server takes `0.9.0` without building
   - the dashboard shows "Zillsh v0.9.0"

## Out of scope

- Updates from the dashboard.
- Automatic, unattended updates.
- Restoring a backup automatically on failure. The steps are printed, not run.

## Notes
