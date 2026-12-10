# Architecture overview

Zillsh has two sides. The **control plane** is where Zillsh itself runs. **Managed servers** are where Odoo runs. The control plane reaches managed servers only over SSH, by running Ansible playbooks.

```mermaid
flowchart LR
  dev["Developer"] -->|git push| git["Git provider"]
  git -->|webhook| api

  subgraph cp["Control plane (Docker Compose)"]
    web["Dashboard<br/>Next.js"] -->|REST| api["API<br/>NestJS"]
    api --> pg[("Postgres")]
    api -->|enqueue| redis[("Redis")]
    redis --> engine["Engine<br/>BullMQ workers<br/>ansible-playbook"]
    engine --> pg
  end

  engine -->|SSH + Ansible| nginx

  subgraph srv["Managed server (Ubuntu LTS, no Docker)"]
    nginx["Nginx<br/>vhost per instance"] --> inst["Odoo instance<br/>own Linux user, systemd unit, venv"]
    inst --> spg[("Postgres<br/>database + role per instance")]
    inst --> src["Shared Odoo checkout<br/>per version"]
  end

  users["Odoo users"] -->|HTTPS| nginx
```

## Control plane

| Part | What it does | Area |
|---|---|---|
| Dashboard | Next.js app with shadcn/ui. Talks only to the API | web |
| API | NestJS. REST endpoints, auth, data model, webhooks. Owns Zillsh's Postgres schema | api |
| Engine | Modules inside the API app. Runs long jobs from BullMQ: spawns `ansible-playbook`, stores and streams its output, later bridges the web shell | engine |
| Postgres | Zillsh's own data: users, teams, servers, instances, repositories, updates | api |
| Redis | BullMQ queues | engine |

The API and the engine start as **one NestJS process**. The API image contains Ansible and an SSH client, plus the playbooks from `infra/ansible/`.

Installed with Docker Compose. This is the only place Zillsh uses Docker in production. From M8, a one-line installer sets it up on a fresh server, optionally with Caddy for HTTPS, and prints a one-time setup token for the first account ([decision 0002](../decisions/0002-installer-and-setup-token.md)).

## Managed servers

A managed server is a plain Ubuntu LTS machine that Zillsh can reach over SSH with sudo rights. Zillsh installs everything on it with Ansible. No Zillsh daemon runs there.

Each Odoo instance is a native process: its own Linux user, systemd unit, Python venv, Postgres database and role, and Nginx vhost. Instances of the same Odoo version share one checkout of the Odoo source. The exact layout is in [server-layout.md](server-layout.md).

The Zillsh host may also be a managed server: the control plane reaches it over SSH like any other.

## Flows

**Add a server.** The user gives a host and SSH access. The API stores the private key encrypted and records the server's host key. The engine runs the `server_bootstrap` playbook. The server becomes ready.

**Push to update.** A developer pushes to a branch an instance tracks. The git host calls that repository's webhook; the API verifies it, gives the repository the pushed commit as its target, creates an Update and enqueues a job. The engine runs the instance playbook with every attached repository: fetch each with its own deploy key, make the venv with `uv`, install the requirements, write the config, keep the database and upgrade the chosen modules, start the systemd unit, write the Nginx vhost. The Update ends as success or failed, and its log is the playbook's output. Update now does the same with every repository at its branch head.

**Copying a database.** The engine dumps another instance's database and restores it into this instance's database, copies the filestore, then runs Odoo's own neutralize command so the copy cannot send mail or run production integrations. Dump and restore is used because a template copy needs the source database to have no connections. A production instance is never the target.

**Backup.** On a schedule, the engine dumps a production database and its filestore and uploads both to the team's S3-compatible storage.

## Contracts between areas

| Contract | Written by | Read by |
|---|---|---|
| [docs/api/openapi.json](../api/README.md) | api | web |
| [playbook-contract.md](playbook-contract.md) | ansible | engine |
| `apps/api/src/engine/jobs.ts` (job names and payloads) | engine | api |
| Live log and web shell stream format, a doc in `docs/api/` from M2 | engine | web |

## Security rules

These hold everywhere and are never simplified away.

- **Secrets at rest are encrypted**: server SSH keys, repository deploy keys, storage credentials, webhook secrets. The key comes from the environment, never from the database or the repo.
- **Secrets never reach logs or command lines.** Playbook variables travel in a file with mode 0600 that is deleted after the run.
- **SSH host keys are checked.** The host key is recorded when a server is added and verified on every run.
- **Webhooks are verified** before they create anything.
- **The web shell runs as the instance's own Linux user**, never as root or the management user.
- **Every query is scoped to a team.** No endpoint returns another team's data.
