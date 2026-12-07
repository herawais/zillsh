---
id: T-019
title: Deploy and remove job contract
area: engine
status: done
depends_on: []
---

# T-019: Deploy and remove job contract

## Goal

The api can enqueue deploys and removals of instances before the engine implements them.

## Context

- `apps/api/src/engine/jobs.ts`
- [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md)

## Deliverables

- In `jobs.ts`: `INSTANCE_DEPLOY = 'instance.deploy'` with `{ buildId: string; runId: string }`, and `INSTANCE_REMOVE = 'instance.remove'` with `{ instanceId: string; runId: string }`.
- A short rule in the engine brief: **one run at a time per server.** Jobs for a server that already has a running run wait (T-021 implements it).

## Acceptance criteria

1. The API's tests, lint and build pass.

## Out of scope

The processors (T-021).

## Notes

**Done.** `jobs.ts` declares `INSTANCE_DEPLOY` (`{ buildId, runId }`) and `INSTANCE_REMOVE` (`{ instanceId, runId }`), and the engine brief states the one-run-per-server rule. The API's tests, lint and build pass (see the commit).

