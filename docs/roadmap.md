# Roadmap

V1 is done when M0 to M6 are done. The owner plans one milestone at a time: only the current milestone has task files in [tasks/](tasks/README.md). Later milestones are listed here so everyone knows where the work is heading, not so anyone builds ahead.

| Milestone | Outcome a user can see |
|---|---|
| **M0 Bootstrap** | Nothing yet for users. The apps exist, run in Docker Compose, and the engine can run a playbook against the test server |
| **M1 Accounts and servers** | Log in, create a team, invite members. Add a server by SSH; Zill bootstraps it and shows it as ready |
| **M2 Projects and builds** | Connect a git repository. A push to a branch produces a running Odoo instance with its own URL and certificate. Build logs stream live |
| **M3 Stages** | Mark branches as development, staging or production. Staging gets a neutralized copy of the production database. Development gets a fresh database per build |
| **M4 Backups** | Production is backed up on a schedule to S3-compatible storage. Restore or download a backup from the dashboard |
| **M5 Developer tools** | Open a web shell on an instance. Read mail caught from non-production instances. Tail the Odoo log |
| **M6 Monitoring and alerts** | See CPU, memory and disk per server and instance. Get notified when a build fails or a server runs low |

## Current milestones: M1 to M6

M1 (T-007 to T-016) is finishing: it is done when T-016's end-to-end test passes, from a fresh install to the test server shown as ready. M2 (T-017 to T-023) runs alongside it: it is done when T-023's end-to-end test deploys a branch and reaches its Odoo instance. M3 (T-024 to T-027) is planned: it is done when T-027's end-to-end test shows production's data in a neutralized staging copy. M4 (T-028 to T-032) is planned: it is done when T-032's end-to-end test restores a production backup. M5 (T-033 to T-036) and M6 (T-037 to T-039) are planned too; v1 is done when T-039's end-to-end test passes. Tasks and dependencies are in [tasks/](tasks/README.md).

M0 is done: T-001 to T-006.

## Not in v1

Billing and plans, public sign-up, Docker or Kubernetes as the Odoo runtime, distros other than Ubuntu LTS, a GitHub App.
