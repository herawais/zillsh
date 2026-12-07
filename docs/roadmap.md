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

## Current milestone: M0

Tasks: [T-001](tasks/T-001-dev-compose.md), [T-002](tasks/T-002-api-bootstrap.md), [T-003](tasks/T-003-web-bootstrap.md), [T-004](tasks/T-004-ansible-bootstrap.md), [T-005](tasks/T-005-engine-runner.md), [T-006](tasks/T-006-production-compose.md).

## Not in v1

Billing and plans, public sign-up, Docker or Kubernetes as the Odoo runtime, distros other than Ubuntu LTS, a GitHub App.
