# Tasks

The backlog. One file per task. Only the current milestone has task files; see [roadmap.md](../roadmap.md).

## M0

| Task | Area | Depends on |
|---|---|---|
| [T-001 Dev compose file](T-001-dev-compose.md) | platform | none |
| [T-002 API bootstrap](T-002-api-bootstrap.md) | api | T-001 |
| [T-003 Dashboard bootstrap](T-003-web-bootstrap.md) | web | T-001 |
| [T-004 Ansible bootstrap](T-004-ansible-bootstrap.md) | ansible | T-001 |
| [T-005 Ansible runner](T-005-engine-runner.md) | engine | T-002, T-004 |
| [T-006 Production compose file](T-006-production-compose.md) | platform | T-002, T-003, T-004 |

The status of a task is in its own file, not in this table.

## Protocol

1. **Pick.** Take a task only if its `area` is yours, its `status` is `todo`, and every task in `depends_on` has `status: done` **on `main`**.
2. **Check it is free.** Run `git branch --list '*T-NNN*'`. If a branch exists, another agent has the task. All worktrees share one repository, so you see every agent's branches.
3. **Claim.** Create your worktree and branch from the current `main`. The branch is the claim. The slug is the task's file name after the id: T-005 is `engine/T-005-engine-runner`.

   ```sh
   git worktree add ../zill-worktrees/<area>-T-NNN -b <area>/T-NNN-<slug> main
   ```

4. **Work** inside your area. Read the files under Context first.
5. **Verify.** Run every acceptance criterion and read its output. A criterion you did not run is not met.
6. **Hand off.** Fill in the task's Notes, set `status: done`, commit that as your last commit, and stop. Do not merge.
7. **Merge.** The owner reviews and merges into `main`. Until then the work is not done for anyone else.

If no task of your area can start yet, claim nothing, create no branch, tell the owner which dependency you are waiting for, and stop.

If you get blocked after claiming, write why in Notes, leave the status as `todo`, commit, and stop.

## Rules

- A task's status is `todo` or `done`. Nothing else.
- Edit only your own task file, and in it only `status` and Notes.
- Agents do not create tasks. If you see work that is missing, propose it in your Notes; the owner decides.
- Stay within the task. Anything under Out of scope stays untouched even if it looks easy.

## Shorthand

In task files, **`dc`** means `docker compose -f compose.dev.yml`. Everything runs through it; see the Docker Compose rule in the root [AGENTS.md](../../AGENTS.md).

## Task file format

```markdown
---
id: T-NNN
title: Short title
area: api | engine | web | ansible | platform
status: todo
depends_on: [T-NNN]
---

# T-NNN: Short title

## Goal
One or two sentences: what exists when this is done, and why it matters.

## Context
Files to read before starting.

## Deliverables
What to create or change.

## Acceptance criteria
Numbered checks: a command to run and what it must show.

## Out of scope
What not to do here.

## Notes
Written by the agent at hand-off: what was done, defaults used for open
decisions, anything the next agent should know, proposed follow-up tasks.
```
