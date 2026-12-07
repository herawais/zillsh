---
id: T-037
title: Metrics collection
area: engine
status: done
depends_on: [T-034]
---

# T-037: Metrics collection

## Goal

Every minute, each ready server reports its load, memory and disk, and each instance its memory and CPU, so the dashboard can chart them and alerts can watch them.

## Context

- [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)
- T-034's `SshExec`
- [open.md](../decisions/open.md): decision 12

## Deliverables

- **A `Metric` entity** (written by this task with a migration, as the engine's own data: server, instance id or null, time, and the values: load average, memory used and total, disk used and total for servers; memory and CPU seconds for instances). The api area reviews it in T-038.
- **A repeatable job every minute** that, for each `ready` server, runs one fixed command through `SshExec` (load from `/proc/loadavg`, memory from `/proc/meminfo`, disk from `df` for `/`, and `systemctl show 'zill-odoo@*'` for each instance's `MemoryCurrent` and `CPUUsageNSec`), parses it and stores one row per server and per instance. A server that cannot be reached is skipped and marked `unreachable`; it becomes `ready` again when it answers.
- **Retention:** rows older than 7 days are deleted daily.

## Acceptance criteria

Tests in `src/engine/` prove each of these, and the API's tests and lint pass:

1. The parser turns a captured command output (fixture) into the expected values.
2. Against the bootstrapped test server, one collection stores a server row with plausible values, and an instance row for a running `zill-odoo@` unit.
3. A server that cannot be reached is marked `unreachable`, and `ready` again after a successful collection.
4. Rows older than 7 days are deleted by the retention job.

## Out of scope

Charts and alerts (T-038 to T-040).

## Notes

**Done.** All four acceptance criteria are proven by `src/engine/metrics/` against the test server; the API's suite has 100 tests.

**Choices made here:**

- **`Metric`** is one table: server readings (load, memory used and total, disk used and total) have `instance_id` null; instance readings set `instance_id` (no foreign key, so readings outlive a removed instance until they expire), memory and CPU seconds. Indexed by server, instance and time; deleted with their server.
- **One read-only command per server** (`/proc/loadavg`, `/proc/meminfo`, `df` for `/`, and `systemctl show` for every `zill-odoo@*` unit), run through `SshExec`. Its systemd queries use `sudo -n`: the management user always has it, and an unprivileged `systemctl` needs D-Bus, which the minimal test server lacks.
- **Job schedulers** (`upsertJobScheduler`, idempotent at every start) run `metrics.collect` every minute and `metrics.prune` daily. They belong to no run, so the processor dispatches them without a server lock. They start only where workers run.
- **Server status:** only `ready` and `unreachable` switch, in one conditional `UPDATE`, so a collection never overrides a bootstrap's state.
- **Tests call the collector directly** without starting the module's lifecycle, so they schedule nothing that other test files would pick up.

**For the next agents:**

- **T-038:** read `metrics` for charts; a `ready`/`unreachable` change is the signal for the unreachable alert.
- **T-021 (merging after this):** its rewritten processor must keep the two `metrics.*` cases, before the run lookup.
- **Platform:** the test server has no D-Bus; real Ubuntu servers do. Nothing needs it now.

