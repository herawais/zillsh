---
id: T-026
title: Builds by stage
area: engine
status: done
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

**Built:** `InstanceDeploy.database()` in `src/engine/processors/instance-jobs.ts` picks the database variables from the branch's stage when the job runs:
- **development:** `fresh` with demo data, every build.
- **production:** `fresh` without demo data while the instance has never deployed successfully (no current build), `keep` after.
- **staging:** `copy` with `zill_copy_from` set to the project's production instance. If there is none, or it isn't `running`, or it's on another server, it builds `fresh` without demo data, after one log line before the playbook's output: `Zill: building staging with a fresh database: <why>.`
- **`zill_mail_catcher`** (from T-021 and T-033) stays `true` for every stage except production.
- **Production and staging builds never overlap,** because runs on one server already go one at a time (T-021).

**Also:** `ZILL_PLAYBOOK_TIMEOUT` now defaults to 3600 seconds, up from 1800. T-024 measured a first deploy at 30 minutes on a busy machine, almost all of it pip building packages. The new default is in the engine brief and the playbook contract.

**Verified** by `src/engine/processors/stage-builds.spec.ts`, end to end against the test server, which the test bootstraps first. It stops instance units left over from a crashed run before it starts, and removes everything it deployed at the end.
1. Production's first build: `base` has no demo data. A config parameter written afterwards survives the second build, which takes about 11 seconds because it's `keep`.
2. A `staging` branch of the same project (`sample-addons.sh branch staging`): the run's result says `database: copied`, and the copy holds production's parameter. `database.is_neutralized` is `true` in the copy only, the copy has no demo data, and its `database.secret` differs from production's.
3. A staging project without production builds fresh, without demo data, and its log has the line above.
4. A development build has demo data.
