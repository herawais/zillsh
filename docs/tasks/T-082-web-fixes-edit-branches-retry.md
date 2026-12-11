---
id: T-082
title: Fresh add forms, server edit, a branch list and Retry in the dashboard
area: web
status: ready
depends_on: [T-081]
---

# T-082: Fresh add forms, server edit, a branch list and Retry in the dashboard

## Goal

The owner's M16, as they see it:
- after a delete, the add forms are empty
- servers can be edited
- attaching a repository offers its branches
- a failed server or instance offers Retry

## Context

- [Decision 0008](../decisions/0008-owner-batch-2026-12-11.md), point 3: all four items. The owner approved them as written.
- **The bug, as the owner saw it:** after deleting a server or an instance, its add form showed the old values until a reload.
  - **The likely cause:** `apps/web/next.config.ts` sets `cacheComponents: true`, so Next keeps the state of pages visited earlier.
  - **Where:** `components/add-server.tsx`, `components/new-instance.tsx`, `delete-server-dialog.tsx` and `remove-instance-dialog.tsx`.
- **T-081's endpoints,** in `docs/api/openapi.json`. Regenerate the client types from it.
- `components/server-view.tsx` ("Bootstrap again"), `components/update-now.tsx` (`useUpdateNow`, a retried creation's new admin password) and `components/instance-record.tsx`.
- `components/attach-repository-dialog.tsx`: the deploy-key step after attaching.
- **The M15 kit and its rules:** [decision 0007](../decisions/0007-compact-dashboard.md) and `components/kit/`.

## Deliverables

1. **The bugs:**
   - **Reproduce first:** a browser test that fails today. It fills the add-server form, leaves, deletes a server, comes back, and expects an empty form. The same for a new instance.
   - **Then fix the cause,** not the symptom of one form. Every add form starts empty when you come to it.
   - **After a delete,** the lists and the sidebar counts are fresh without a reload.
2. **Server edit:** an Edit action on the server's page, owners and admins only, with name, address, SSH port and SSH user.
   - **"This server"** shows only the name.
   - **Before you save,** a changed address, port or user says: "Zillsh will ask you to confirm the new host key, then bootstrap again."
   - **After saving,** the server shows the same scan-and-confirm step as a new one.
   - **A changed address** also says each instance's domain must point to the new address.
   - **A 409** shows its message.
3. **The branch list,** in the attach dialog:
   - **Addons over HTTPS:** after the URL, the branch field becomes a list of the repository's branches, with the default picked.
   - **SSH:** after attaching, the deploy-key step has "I've added it", which loads the list. Picking a branch there saves it before "Deploy now".
   - **Typing a name still works** when the list fails, under the failure's message.
   - **Changing an attached repository's branch** uses the same list.
   - **Enterprise is unchanged.**
4. **Retry:** when a server's last bootstrap failed, or an instance's last update failed:
   - **A banner** at the top of its page shows the step that failed, the error's first line, and **Retry**.
   - **Retry** is "Bootstrap again" for a server, and "Update now" for an instance, including the new admin password dialog after a retried creation.
   - **Who sees Retry:** only those who may run it. Others see the banner without the button.
   - **Where the step comes from:** the run's data. If the API doesn't give the failed step, show the error alone, and say so in your Notes for an api follow-up.

## Acceptance criteria

1. **`tsc`, lint and unit tests pass.**
2. **The new browser tests pass, once,** after all the work is done:
   - the two add forms after a delete
   - a server edited (name, then address, then the confirm step)
   - the branch list for the sample repository over SSH, after authorizing its deploy key
   - Retry on a failed update
3. **The browser projects your changes touch pass, once.** Then the full browser suite once, as the last thing, as M16's single full run. Rerun only what fails.
4. **Screenshots** of the edit form, the branch list and the Retry banner, at 1440 and 768 wide, in `test-results/T-082/`.

## Out of scope

- The API (T-081).
- Retry for other jobs (settings, backups, restores).

## Notes
