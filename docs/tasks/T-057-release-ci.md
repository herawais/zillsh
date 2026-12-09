---
id: T-057
title: Release CI, images on GHCR and the changelog
area: platform
status: todo
depends_on: [T-056]
---

# T-057: Release CI, images on GHCR and the changelog

## Goal

Pushing a tag `vX.Y.Z` makes GitHub run the checks, build the API and dashboard images for `amd64` and `arm64`, publish them to GitHub Container Registry, and create the GitHub Release from `CHANGELOG.md` ([decision 0003](../decisions/0003-versions-and-updates.md)). The images know their version.

## Context

- [Decision 0003](../decisions/0003-versions-and-updates.md).
- `infra/docker/api.Dockerfile` and `web.Dockerfile`, `compose.prod.yml`.
- The repository has no `.github/` yet. GitHub's own code scanning runs on its side and stays as it is.
- The Platform section of the root [AGENTS.md](../../AGENTS.md): pin tool versions, including actions.

## Deliverables

1. **The version in the images.**
   - Both Dockerfiles take `ARG ZILLSH_VERSION=dev` and expose it as the `ZILLSH_VERSION` environment variable.
   - `compose.prod.yml` passes it through from `.env`, defaulting to `dev`, so a build from source still works.
   - The images also get OCI labels: version, source and revision.
2. **`.github/workflows/release.yml`,** on a pushed tag `v*.*.*`, with these jobs:
   - **Checks:** install, then the API's and the dashboard's lint, `tsc`, unit tests and build, and shellcheck. The API's end-to-end suite needs the test server and stays local.
   - **Images:** after the checks, Buildx with QEMU builds `ghcr.io/herawais/zillsh-api` and `zillsh-web` for `linux/amd64` and `linux/arm64`, with `ZILLSH_VERSION` from the tag (without the "v").
     - Tags: `X.Y.Z`, plus `X.Y` and `latest` only for a release without a prerelease suffix.
     - It pushes with the workflow's own `GITHUB_TOKEN` (`packages: write`). There's no stored secret.
   - **Release:** creates the GitHub Release, using the tag's section of `CHANGELOG.md` as its notes, and marks it as a prerelease when the tag has a suffix such as `-rc.1`.
   - Every action is pinned to a full commit SHA, with the version in a comment.
3. **`.github/workflows/checks.yml`:** the same checks on every push to `main` and on pull requests.
4. **`CHANGELOG.md`** in the Keep a Changelog format, with an `Unreleased` section and a `0.9.0` section summarising what exists today: v1, M7, M8, T-055 and T-056. Write it for users, not about tasks.
5. **`docs/releasing.md`:** how to cut a release: update the changelog, tag, push, then check the workflow and the packages page. Also how to make the GHCR packages public the first time; that's one owner step in GitHub's settings.
6. **actionlint,** pinned, in the dev image. Both workflows pass it.

## Acceptance criteria

1. actionlint and shellcheck pass. Both Dockerfiles build locally with `ZILLSH_VERSION=0.9.0-test`, and the version shows in the running containers' environment.
2. **A local multi-arch build:** `docker buildx build --platform linux/amd64,linux/arm64` succeeds for both images, built but not pushed. The amd64 build is emulated here, so the Notes give the time.
3. **The changelog extraction** the workflow uses, a small script under `.github/` or `infra/`, prints the `0.9.0` section, and a missing section fails it. It has a test.
4. **The real run:** when the branch is ready, the agent stops and reports. The owner merges, then pushes a release-candidate tag `v0.9.0-rc.1`.
   - The workflow must pass on GitHub: the checks green, both images on GHCR for both architectures, and a prerelease created.
   - The coordinator checks this with the owner. A failure there is fixed in this task.

## Out of scope

- Using the images in `compose.prod.yml` and the installer (T-059).
- The version shown in the dashboard (T-058).
- Signing images.

## Notes
