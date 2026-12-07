---
id: T-029
title: S3-compatible storage for development
area: platform
status: todo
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
