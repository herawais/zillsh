---
id: T-029
title: S3-compatible storage for development
area: platform
status: done
depends_on: []
---

# T-029: S3-compatible storage for development

## Goal

Developers and tests have an S3-compatible store in the dev stack, reachable from the API, the test server and the e2e browser, so backups can be tested without a cloud account.

## Context

- `compose.dev.yml`, the root `AGENTS.md`

## Deliverables

- **An `s3` service** in `compose.dev.yml` from an actively published, open-source S3-compatible server image (pinned), with fixed development credentials and a bucket `zill-backups` created on start. No host port is needed; `S3_ENDPOINT`-style variables for `dev` and `api` give tests its address and credentials.
- **The root `AGENTS.md`** says how to reach it and with which credentials.

## Acceptance criteria

1. `dc up -d --wait s3` comes up healthy, and the bucket exists.
2. From the `dev` service, an S3 client lists the bucket with the development credentials; from the test server, `curl` reaches the service.

## Out of scope

Production storage: teams bring their own (T-030).

## Notes

**Done.** Both acceptance criteria were run and pass. From the `dev` service, `curl --aws-sigv4` uploaded, listed, read and deleted an object in `zill-backups`, and a wrong secret got 403. The test server reaches `http://s3:7070`.

**Choices made here:**

- **versitygw v1.12.0** (Apache-2.0, published weekly) serving a volume in its posix mode, where each folder is a bucket, so the bucket is created with `mkdir` before it starts. MinIO's Docker Hub images are no longer published.
- **Development credentials** are fixed (`zill-dev` / `zill-dev-secret-key`) and given to `dev`, `api` and `e2e` as `ZILL_DEV_S3_*`. They are for tests only; teams bring their own storage (T-030).
- **The dev image gains `curl`,** which signs S3 requests itself (`--aws-sigv4`) and is generally useful in the tool container.

**For the next agents:** start the service with `dc up -d --wait s3`. From Node, use the S3 SDK with `forcePathStyle: true` and the endpoint above.

