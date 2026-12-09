# 0003: Versions, releases and updating an install

Date: 2026-12-09

## Context

The repository is public, and people install Zillsh with the one-line installer. Re-running the installer already updates an install, keeping `.env` and the data. But it always takes whatever is on `main`. That leaves real gaps:

- Zillsh has no versions or changelog.
- Users can't see what they run.
- Nothing tells them an update exists.
- Every install and update compiles the images on the server, which takes about 3 minutes here and much longer on a small VPS.

## Decision (owner, 2026-12-09)

1. **Versions are SemVer tags, starting in 0.x.** The first release is `v0.9.0`: usable, but not yet proven in production. Breaking changes are allowed between 0.x releases and are called out in the changelog. `v1.0.0` comes once real installs have run well.
2. **A release is a git tag `vX.Y.Z` with a GitHub Release.** Its notes come from `CHANGELOG.md`.
3. **Releases come with prebuilt images.**
   - Pushing a tag makes CI run the checks, then build the API and dashboard images for `amd64` and `arm64`.
   - They are published to GitHub Container Registry as `ghcr.io/herawais/zillsh-api:X.Y.Z` and `zillsh-web:X.Y.Z`.
   - `compose.prod.yml` uses those images. Building from source stays possible for the edge channel and for development.
4. **New installs and updates take the latest release by default.**
   - `--version vX.Y.Z` picks one release.
   - `--channel edge` follows `main` and builds on the server, as today.
5. **Updating runs on the server, never from the dashboard.**
   - The installer adds a `zillsh` command with `update`, `version`, `status` and `setup-link`. `sudo zillsh update` updates; running the installer again does the same.
   - **Before updating,** it backs up Zillsh's own database to `/opt/zillsh/backups/`.
   - Then it pulls the new images and restarts. Migrations run as the API starts.
   - It checks health afterwards. If the update fails, it says how to go back: the previous version plus the backup. Migrations only go forward.
   - **No container gets the Docker socket.** That access would be root on the host, behind a web-facing app.
6. **The dashboard shows the version and announces updates.**
   - The running version appears in the footer or user menu, and the API reports it on `/health`.
   - At most once a day, the API asks GitHub for the latest release. The request carries nothing about the install. Owners and admins then see "Update available: vX.Y.Z", with a link to the release notes and the command to run.
   - The check can be turned off in `.env`.

## Consequences

- **This is a milestone of work**, proposed as M9 on the roadmap:
  - **platform:** CI for tags, images on GHCR, `compose.prod.yml` on images, the `zillsh` command, the update with its backup and health check, the installer's channels and versions, and tests that update one release to the next
  - **api:** the version on `/health`, and the update check
  - **web:** the version, and the update notice
  - **docs:** `CHANGELOG.md`, and how releases are cut
- Open decision 13 (CI) is settled for releases, and the CI also runs the checks.
- Updating Zillsh doesn't touch the managed servers. A release that changes playbooks takes effect on each server's next bootstrap or deploy, and the changelog says when that matters.
- Downgrading isn't supported, beyond restoring the backup the update made.
