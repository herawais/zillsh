---
id: T-145
title: Hardening, second batch
area: api, engine
status: done
depends_on: [T-144]
---

# T-145: Hardening, second batch

## Goal

The owner, 2026-12-24: three more small hardening changes, each with its test, found by reading the code. They share one branch because each is small and they are released together. Nothing is pushed until the owner releases them.

## Context

- [apps/api/AGENTS.md](../../apps/api/AGENTS.md) and [apps/api/src/engine/AGENTS.md](../../apps/api/src/engine/AGENTS.md).
- `apps/api/src/engine/processors/engine.processor.ts`, `apps/api/src/engine/jobs.ts`, and where the api queues each job.
- `apps/api/src/modules/teams/teams.service.ts`, `apps/api/src/modules/backups/storages.service.ts`.
- [domain-model.md](../architecture/domain-model.md), [docs/api/README.md](../api/README.md).

## Deliverables

1. **engine:** a job with a run is carried out as the job Zillsh's records name for that run, with the ids they name: the run's kind, and the update, settings version, backup, restore, instance or storage stored with the run when it was queued. The queue says when a run starts, never what it does. What else a job carries, its options, stays. A queued run that nothing names any more fails with one line in its log, and nothing is carried out. A job of a run's kind that names no run is skipped. A removal takes only a backup of its own instance as its final backup.
2. **api:** the pending invites a member made in a team end when the member leaves or is removed, and when the member gets a role that may not make them: an admin keeps the invites an admin may make, a developer keeps none.
3. **api:** changing the host or port of an SFTP storage that has a password takes a password with the change, or `password: null` to go back to the key; otherwise 400 and nothing changes. A change that sends the same host and port back asks for nothing.

## Acceptance criteria

1. **Fast checks:** the API's lint, `tsc` and prettier pass.
2. **The engine's test** (`engine.processor.spec.ts`) shows each kind of run carried out as its records name it, whatever the job says; the queued run that nothing names failed, with its line; a run that is no longer queued left alone; the job without a run skipped; and a removal that names another instance's backup stopped, with that backup untouched.
3. **The API's tests** show the invites (`teams.e2e-spec.ts`) and the SFTP password (`backup-storages.e2e-spec.ts`).
4. **The API's whole suite** passes with the test server, and the engine's cluster specs pass with the cluster: the first deliverable changes how every run starts.

## Out of scope

- The options a job carries beside its ids, such as what a removal keeps.
- Any change to the dashboard: its storage form shows the new refusal under Password as it is.
- Sign-in limits, and anything in the cluster's network: the owner has not decided on them.

## Notes

**Handed off on 2026-12-25.** Branch `api/T-145-hardening-batch-2`, on `main` at `e98a98e` (v0.16.2): one commit per deliverable, one for this file and the changelog. Nothing is pushed, and the merge is the coordinator's. The checks below ran on `main` at `edbc590`; the branch was then rebased over v0.16.2, which changes the installer, the bootstrap playbook and the version numbers, and the fast checks and the new tests passed again.

**Done:** all three deliverables.

### 1. A run's job

`processors/run-job.ts` (`jobOfRun`) reads what a run is for, and `EngineProcessor` carries out that job with those ids before anything else is dispatched:

| The run's kind | Its job | Named by |
|---|---|---|
| `server_bootstrap`, `server_create`, `cluster_check` | the server's own three | the run's own server |
| `instance_deploy` | `instance.update` | the update whose run it is |
| `instance_configure` | `instance.configure`, else `instance.restart` | the settings version whose run it is, else the instance whose `restart_run_id` it is |
| `instance_stop`, `instance_start` | the same two | the instance whose `restart_run_id` it is |
| `instance_domains` | `instance.domains` | the instance whose `domains_run_id` it is |
| `instance_remove` | `instance.remove` | the instance whose `removal_run_id` it is |
| `instance_backup` | `instance.backup` | the backup whose run it is |
| `instance_restore` | `instance.restore` | the restore whose run it is: its instance and its backup |
| `backup_export` | `backup.export` | the backup whose `export_run_id` it is |
| `backup_folder` | `backup.folder` | the storage whose run it is; `absent` while the storage is `removing`, else `present` |

- **A run that touches two objects** takes both from one record. A creation, a copy and a start from a backup are an update: its instance, its source and its backup are the update's own columns, written by the API with the run. A restore's instance and backup are its restore's. So no job can pair a run with another object: there is no "wrong object" left to refuse, and such a job is carried out as the run's own, with a warning in the API's log.
- **The one new end** is a queued run that nothing names: it fails with `Zillsh: this run did not start: what it was queued for is gone.` and nothing is carried out. What can be left then:
  - An update, a settings version, a backup or a zip whose record is gone: the record that could be stuck is the one that is gone.
  - A restore whose backup was deleted before it started: queuing a restore doesn't change the instance's status, so the instance stays as it was. Before, this run failed too and Activity said "Restore into … failed"; now the run's log says why and Activity says nothing.
  - A restart, stop, start, domains run or removal: the API replaces the instance's column only when no earlier run is queued, and the processors already looked the instance up by the same column. A server folder's run: the same, by the storage's `runId`.
  - A server's own runs are always named.
  - So no server stays bootstrapping, no instance updating and no backup running because of it. One case is not reachable through the API and not handled: a removal whose instance is gone before its job starts (an instance goes only by its own removal's run) would fail with the line and leave its final backup queued.
- **A job of a run's kind without a run** is skipped with an error in the log. Before, it reached the processor.
- **A removal's final backup** is looked up by its id and its source instance, which stays on the backup once the instance is gone.
- **Left as it is:** the options a job carries and no record holds: what a removal keeps and deletes and the status it goes back to, a folder's "delete its backups", and the certificates to renew. Binding them needs columns, a change of the api area.
- M33 added no job and no kind of run: the list above is every `playbook` the api and the engine store.

### 2. Invites

- **Which go:** the pending ones (not accepted, not expired) the member made in that team. On leaving or removal, all of them. On a change of role, those the new role may not make: to admin, their invites of owners; to developer, all; to owner, none. Invites they made in other teams, invites others made, and accepted or expired ones stay.
- **Who sees it:** on leaving or removal, Activity: "Third was removed, and the 2 pending invites they made ended". A change of role records nothing in Activity, as before. The Members page reloads after both, so the invites leave its pending list at once. Someone who opens an ended link reads "This invite link is not valid".

### 3. SFTP password

- Asked only when the host or port differs from the stored one and the storage has a password. The name, user, folder and retention, and the same host and port sent back, ask for nothing. A storage that logs in with its key moves freely.
- **The dashboard needs no change:** its form sends only the fields that changed, and a password only when one is typed. The refusal starts with `sftp.password`, which the form puts under Password, as its test shows for `s3.endpoint`. Not looked at in a browser.

### Checks

- **Fast checks:** prettier, lint (0 warnings) and `tsc` are clean. `openapi.json`, regenerated, is unchanged.
- **Each new test failed before its change:** the engine's five on what the queue's job said (a job of another kind was carried out as given, a run no longer queued was started, another instance's backup was run), then the job without a run (carried out); the invites' (all four links still worked), and later its count (3 where 2 were pending); the storage's (200 where 400 is expected).
- **The API's whole suite,** with `testserver`, `s3` and `cloudserver` up: 108 files and 737 tests passed in 54 minutes; the 6 files and 33 tests skipped are the cluster's. After it, one line changed (an expired invite is left alone and not counted) with its test: `teams.e2e-spec.ts` passed again (8), and the fast checks.
- **The engine's six cluster specs,** with `cluster`, `testserver` and `s3` up, 80 minutes: 29 of 33 tests passed at once. `cluster-backups` (9), `cluster-domains` (8), `cluster-instance` (1) and `cluster-tools` (5) passed whole.
  - `cluster-check` (4) had 3 failures: it expects an empty cluster, and `cluster-backups`, which ran before it, leaves two instances (as in T-141's notes). With those deleted it passed, 4 of 4.
  - `cluster-mail-login` (6) had 1 failure, twice: "stopped, it has no users to read; and no token or message is anywhere" found the last Nginx pod's log empty a second after its request. It fails the same way on `main` at `edbc590`, without this branch, in the same cluster. Its five other tests, which create, restore and stop an instance through the queue, passed each time. The cluster was built new for this task; the cause was not looked for further.
    - After the hand-off, the coordinator changed that wait: it read only the last pod listed, for one second; now it asks again, for up to a minute, until any of Nginx's pods has the line. The spec then passed, 6 of 6. Which of the two was the cause was not proven.
- **Memory:** 5.2 GB of Docker's 11.7 was free at the lowest, with the cluster up.

### Not checked

- The browser suite, the dashboard's own tests (nothing of it changed) and the storage form in a browser.
- The chart's test, the installer's test and the runtime image's test: none of their files changed.
