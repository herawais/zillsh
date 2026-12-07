---
id: T-026
title: Builds by stage
area: engine
status: todo
depends_on: [T-021, T-024, T-025]
---

# T-026: Builds by stage

## Goal

Each build gives its instance the database its branch's stage calls for.

## Context

- [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)
- T-021's `instance.deploy`, T-024's contract additions, T-025's stages
- [open.md](../decisions/open.md): decision 23

## Deliverables

- **`instance.deploy` sends, by the branch's stage at build time:**

  | Stage | First build | Later builds |
  |---|---|---|
  | development | `fresh`, demo data | `fresh`, demo data |
  | production | `fresh`, no demo data | `keep` |
  | staging | `copy` from the production instance | `copy` again |

- **Staging without a usable production instance** (none, not `running`, or on another server) builds `fresh` without demo data, and the log says why in one line before the playbook's output.
- **A production build never runs while that production instance is being copied,** and the reverse: runs on one server already go one at a time (T-021), which covers it.

## Acceptance criteria

Tests in `src/engine/` prove each of these against the test server and the fixture repository, and the API's tests and lint pass:

1. A production branch's first build has no demo data; a record created afterwards survives its second build.
2. A staging build copies that record from production, and the copy is neutralized.
3. A staging build with no production instance builds fresh, and its log says why.
4. A development build still gets a fresh database with demo data.

## Out of scope

Backups (M4).

## Notes
