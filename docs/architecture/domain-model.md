# Domain model

> **Status: proposal.** Build to it as written (open decision 3 in [open.md](../decisions/open.md)). The owner may change it. Owned by the api area.

These are the words Zillsh uses. Use them exactly, in code, API paths, UI text and docs.

## Glossary

| Term | Meaning |
|---|---|
| **Team** | The owner of everything else. Every server, project and backup belongs to exactly one team |
| **User** | A person who logs in. Belongs to teams through memberships |
| **Session** | One logged-in browser: a random token in the `zill_session` cookie, valid 30 days |
| **Setup token** | The one-time token in the link the installer prints, which creates the first account. Valid 24 hours; a new one voids the old one ([decision 0002](../decisions/0002-installer-and-setup-token.md)) |
| **Membership** | A user's role in one team: `owner`, `admin` or `developer` |
| **Invite** | A single-use link that adds one person to a team with one role, valid 7 days |
| **Server** | A machine Zillsh manages over SSH |
| **Project** | One git repository of Odoo addons, deployed at one Odoo version |
| **Branch** | A git branch of a project that Zillsh tracks. Has a stage |
| **Stage** | `development`, `staging` or `production`. Decides how a branch's database is created and whether mail is real |
| **Run** | One playbook execution against a server, such as a bootstrap. Has a status and a log |
| **Build** | One attempt to deploy one commit of a branch. Has a status and a log |
| **Instance** | The running Odoo process for a branch on a server |
| **Settings** | An instance's extra Odoo options (lines of its `odoo.conf`) and extra Python packages (requirement lines), applied by a run of `instance_configure` and kept by every deploy |
| **Backup** | A stored copy of an instance's database and filestore |
| **Notification** | Something a team should know: a failed run, a server down or recovered, high disk or memory. Read state is per user |
| **Alert** | An open problem on a server (unreachable, disk, memory), raised once and resolved once |

## Entities

```mermaid
erDiagram
  TEAM ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : has
  TEAM ||--o{ SERVER : owns
  TEAM ||--o{ PROJECT : owns
  TEAM ||--o{ BACKUP_STORAGE : owns
  PROJECT ||--o{ BRANCH : tracks
  BRANCH ||--o{ BUILD : has
  BRANCH ||--o| INSTANCE : "runs as"
  SERVER ||--o{ INSTANCE : hosts
  INSTANCE ||--o{ DOMAIN : "served at"
  INSTANCE ||--o{ BACKUP : has
  BACKUP_STORAGE ||--o{ BACKUP : stores
```

| Entity | Key fields |
|---|---|
| User | email (stored lower-case, unique), password hash (scrypt), name |
| Session | user, SHA-256 of the cookie's token, expires at |
| SetupToken | SHA-256 of the link's token, expires at, created at; at most one, deleted when the first account is created |
| Team | name, webhook URL and secret (encrypted), base domain (instances get `<branch>-<project>.<base domain>`), certificates (`none` or `letsencrypt`) and their email |
| Membership | user, team, role; one per user and team |
| Invite | team, role, SHA-256 of the link's token, created by, expires at, accepted at and by |
| Server | team, name, host, SSH port, SSH user, private key (encrypted), public key, host key (trusted), scanned host key (offered, not yet trusted), status (`new`, `bootstrapping`, `ready`, `unreachable`, `failed`), facts reported by bootstrap, this server (the machine Zillsh runs on: true for one server at most, across all teams) |
| ThisServerKey | a single row: SSH user, SSH port, private key (encrypted), public key, host key (trusted). Written by the installer (`node dist/cli.js this-server-key`) when it allows adding the machine Zillsh runs on. A team that adds it gets a Server with `host.docker.internal` as its host and a copy of this key; deleting that server frees it for any team |
| Run | server, playbook, status (`queued`, `running`, `success`, `failed`), log, result, created by, created, started and finished at |
| Project | team, name, slug (unique in the team), git URL (SSH or HTTPS), deploy key (public part, and private part encrypted), webhook secret (encrypted), Odoo version (`16.0` to `19.0`), server new instances run on |
| Branch | project, name (unique in the project), stage (`development` until M3) |
| Build | branch, its run (which holds status, log and times), commit hash and message (from the push, or reported by the deploy), trigger (`push`, `manual`), created by |
| Instance | id (8 lowercase letters and digits), branch (one at most), server, HTTP and gevent ports (unique per server, from 8100), host name, status (`deploying`, `running`, `failed`, `removing`), current build; its settings: Odoo options (name to value) and Python packages (a list) as last applied, empty for a new instance, a staging copy included; pending settings and the settings run (the latest `instance_configure` run, which applies the pending ones); requirements (the repository's `requirements.txt` at the last successful deploy) |
| Domain | instance, hostname, certificate status |
| Notification | team, kind, severity (`info`, `warning`, `critical`, `resolved`), message, link, created at; reads per user |
| Activity | team, kind (`build.queued`, `build.started`, `build.succeeded`, `build.failed`, `stage.changed`, `backup.*`, `restore.*`, `server.*`, `alert.*`, `member.*` and the rest in [events.md](../api/events.md)), project, branch, instance, related instance, server, actor, message, link, created at; kept 90 days. Every event worth showing a person, and the stream's replay source |
| Alert | server, kind (`unreachable`, `disk`, `memory`), opened at, resolved at; one open per server and kind |
| Metric | server, instance id (null for the server itself), time, load, memory, disk, CPU seconds; kept 7 days |
| BackupStorage | team (one each), endpoint, region, bucket, path prefix, access key, secret key (encrypted), retention: daily, weekly and monthly counts (7, 4, 3) |
| Backup | team, instance (null once removed; its id and host name are kept), project, kind (`scheduled`, `manual`), object key (`<prefix>/<team>/<project>/<instance>/<UTC time>`, holding `database.dump` and `filestore.tar.gz`), status, run, sizes, created by and at |

The instance's Linux user, database, Postgres role, systemd unit and vhost names are all derived from its id. See [server-layout.md](server-layout.md).

## Roles

| Action | owner | admin | developer |
|---|---|---|---|
| See the team, its members and its servers | yes | yes | yes |
| Invite, change roles, remove members | yes | yes, except owners | no |
| Grant or remove the owner role | yes | no | no |
| Add, bootstrap and delete servers | yes | yes | no |
| See an instance's settings | yes | yes | yes |
| Change an instance's settings | yes | yes, except on production | no |
| Rename or delete the team | yes | no | no |

A team always keeps at least one owner. Anyone may leave a team, except its last owner.

## Rules

- A project has at most **one production branch** (a partial unique index enforces it). Only owners choose it, change it, remove it, or delete a project that has one.
- A branch's stage takes effect at its next build. Branches created by a push start as `development`.
- A branch has at most **one instance**. A new build redeploys that instance; it does not create a second one.
- A build belongs to one branch and never changes branch.
- Deleting a branch in git removes its instance. A push deleting the production branch is ignored: its instance stays.
- An instance's settings change through a run: saving stores them as pending and queues `instance_configure`, and they become the applied ones only if it succeeds. A failed or interrupted run drops them, and the applied ones stay, as the playbook restores them on the server. One change at a time per instance, and only once it has been deployed.
- Every deploy applies the instance's applied settings. While its stage catches mail, `smtp_*` options are left out: they stay stored, and apply again in production.

## What a stage means

| | development | staging | production |
|---|---|---|---|
| Database on first build | Fresh, with demo data | Neutralized copy of production | Fresh, without demo data, or restored from a backup |
| Database on later builds | Dropped and created fresh | A new neutralized copy of production | Kept; the repository's modules are updated |
| Outgoing mail | Caught | Caught | Sent |
| Scheduled backups | No | No | Yes |
