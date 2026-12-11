# Domain model

> **Status: proposal.** Build to it as written (open decision 3 in [open.md](../decisions/open.md)). The owner may change it. Owned by the api area. Since M12 the model is instances first ([decision 0004](../decisions/0004-instances-first.md)).

These are the words Zillsh uses. Use them exactly, in code, API paths, UI text and docs. *Project*, *branch* as a record, *stage* and *build* are gone. A *branch* is only ever a git branch.

## Glossary

| Term | Meaning |
|---|---|
| **Team** | The owner of everything else. Every server, instance and backup belongs to exactly one team |
| **User** | A person who logs in. Belongs to teams through memberships |
| **Session** | One logged-in browser: a random token in the `zill_session` cookie, valid 30 days |
| **Setup token** | The one-time token in the link the installer prints, which creates the first account. Valid 24 hours; a new one voids the old one ([decision 0002](../decisions/0002-installer-and-setup-token.md)) |
| **Membership** | A user's role in one team: `owner`, `admin` or `developer` |
| **Invite** | A single-use link that adds one person to a team with one role, valid 7 days |
| **Server** | A machine Zillsh manages over SSH |
| **Instance** | One Odoo installation on a server: its own Linux user, venv, database, `odoo.conf`, unit and site. A record of its own in a team |
| **Production** | An instance's switch. On: mail is sent, a backup runs daily, and the stricter rules apply. Off: mail is caught, and no backups are scheduled |
| **Edition** | *Enterprise* when an Enterprise repository is attached, otherwise *Community*. Derived, never stored |
| **Repository** | A git repository attached to an instance, with its URL, branch, kind (*Addons* or *Enterprise*), position, deploy key and Update on push switch |
| **Update** | One pull-and-restart of an instance. Each has a trigger, the commits it deployed, a module upgrade choice, and a run with status and log |
| **Run** | One playbook execution against a server, such as a bootstrap or an update. Has a status and a log |
| **Odoo configuration** | The instance's own lines of `odoo.conf`, kept as a text file with versions |
| **Python requirements** | The instance's own `requirements.txt`, kept as a text file with versions |
| **Settings version** | One saved state of either file: `pending` while its run applies it, then `applied` or `failed`. The current file is the latest applied version |
| **Backup** | A stored copy of an instance's database and filestore |
| **Notification** | Something a team should know: a failed run, a server down or recovered, high disk or memory, and since M14 a success (an update, backup or restore succeeded, a server ready). Successes reach destinations, never the bell. Read state is per user |
| **Destination** | Where a team's notifications are sent: a Slack-format or signed JSON webhook, with the events it takes. Replaces the team's single webhook (M14) |
| **Alert** | An open problem on a server (unreachable, disk, memory), raised once and resolved once |

## Entities

```mermaid
erDiagram
  TEAM ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : has
  TEAM ||--o{ SERVER : owns
  TEAM ||--o{ INSTANCE : owns
  TEAM ||--o| BACKUP_STORAGE : owns
  TEAM ||--o{ DESTINATION : "notifies through"
  SERVER ||--o{ INSTANCE : hosts
  INSTANCE ||--o{ REPOSITORY : "has attached"
  INSTANCE ||--o{ UPDATE : has
  UPDATE ||--|| RUN : "runs as"
  INSTANCE ||--o{ SETTINGS_VERSION : has
  SETTINGS_VERSION |o--o| RUN : "applied by"
  INSTANCE |o--o{ BACKUP : has
  BACKUP_STORAGE ||--o{ BACKUP : stores
```

| Entity | Key fields |
|---|---|
| User | email (stored lower-case, unique), password hash (scrypt), name |
| Session | user, SHA-256 of the cookie's token, expires at |
| SetupToken | SHA-256 of the link's token, expires at, created at; at most one, deleted when the first account is created |
| Team | name, base domain (instances without a domain get `<name>.<base domain>`), certificates (`none` or `letsencrypt`) and their email |
| Membership | user, team, role; one per user and team |
| Invite | team, role, SHA-256 of the link's token, created by, expires at, accepted at and by |
| Server | team, name (unique in the team, ignoring case, when edited), host, SSH port, SSH user, private key (encrypted), public key, host key (trusted), scanned host key (offered, not yet trusted), status (`new`, `bootstrapping`, `ready`, `unreachable`, `failed`), facts reported by bootstrap, this server (the machine Zillsh runs on: true for one server at most, across all teams) |
| ThisServerKey | a single row: SSH user, SSH port, private key (encrypted), public key, host key (trusted). Written by the installer (`node dist/cli.js this-server-key`) when it allows adding the machine Zillsh runs on. A team that adds it gets a Server whose host is the API's `ZILL_THIS_SERVER_HOST` (`host.docker.internal` in Docker mode, `127.0.0.1` in a native install) and a copy of this key; deleting that server frees it for any team |
| Run | server, playbook, status (`queued`, `running`, `success`, `failed`), log, result, created by, created, started and finished at |
| Instance | id (8 lowercase letters and digits), team, name (`^[a-z][a-z0-9-]{0,30}[a-z0-9]$`, unique in the team, never changed), server (one of the team's `ready` servers, never changed), Odoo version (`16.0` to `19.0`, never changed), domain (optional, lower-case), host name (the domain, or `<name>.<team base domain>`; unique across all instances), production, language (an Odoo language code, default `en_US`), country (ISO 3166 alpha-2, or empty), demo, status (`creating`, `updating`, `running`, `failed`, `removing`), HTTP and gevent ports (unique per server, from 8100), current update (the latest successful one), managed configuration (the masked, Zillsh-managed part of `odoo.conf`, as the last update, settings run or restart reported it), its latest restart run, created at |
| Repository | id (8 lowercase letters and digits, unique across Zillsh), instance, kind (`addons` or `enterprise`), position (1, 2, … among the instance's Addons repositories; none for Enterprise, which always comes last), URL (SSH or public HTTPS), name (derived from the URL's path, for example `acme/addons`), branch (a git branch; for Enterprise always the Odoo version), deploy key (an ed25519 pair: public part, private part encrypted; unused for HTTPS), webhook secret (encrypted), Update on push, deployed commit, its first line and when (empty until an update includes it), target (the commit the next update brings it to; empty means the branch head), requirements (its `requirements.txt` at the last update), created at |
| Update | id, instance, run (which holds status, log, times and who queued it), trigger (`create`, `manual`, `push`, `repository`, `copy`, `domain`, `production`), upgrade (`none`, `all`, or a list of module names), database (`create`, `keep` or `copy`), copy from (the source instance of a copy), to heads (whether it brings every repository to its branch head), admin password (for a create: random, encrypted, and only until its run ends), repositories (what it deployed: per repository its id, name, branch, commit and commit message), duplicates (modules found in more than one repository), skipped upgrades, created at |
| SettingsVersion | id, instance, kind (`odoo_conf` or `requirements`), text (the whole file; `odoo_conf` encrypted, `requirements` plain), status (`pending`, `applied`, `failed`), run (its `instance_configure` run), error (why the run failed), created by, created at. At most 50 per instance and kind |
| Notification | team, kind (below), severity (`info`, `warning`, `critical`, `resolved`), message, link, the instance it is about (no foreign key; null for server events), created at; reads per user |
| Destination | team, name (1 to 60 characters, unique in the team), type (`slack` or `webhook`), URL (at most 500 characters, encrypted, never returned), URL hint (scheme, host and the URL's last 4 characters, shown in its place), secret (`webhook` only: 32 random bytes as hex, encrypted, shown once when created), events (a non-empty set of the nine kinds below plus `server_problems`), Production only (default off), last success at, last failure at and last error (a few words, never the URL, its query string or a response body), created at. At most 10 per team |
| Activity | team, kind (`update.*`, `instance.created`, `instance.production_changed`, `instance.removal_*`, `repository.attached`, `repository.detached`, `settings.*`, `backup.*`, `restore.*`, `server.*`, `alert.*`, `member.*`; the list is in [events.md](../api/events.md)), instance, related instance, server, actor, message, link, created at; kept 90 days. Every event worth showing a person, and the stream's replay source |
| Alert | server, kind (`unreachable`, `disk`, `memory`), opened at, resolved at; one open per server and kind |
| Metric | server, instance id (null for the server itself), time, load, memory, disk, CPU seconds, the server's CPU count; kept 7 days |
| BackupStorage | team (one each), endpoint, region, bucket, path prefix, access key, secret key (encrypted), retention: daily, weekly and monthly counts (7, 4, 3) |
| Backup | team, instance (null once removed), the instance's id, name and host name (kept after removal), kind (`scheduled`, `manual`), object key (`<prefix>/<team>/<instance id>/<UTC time>`, holding `database.dump` and `filestore.tar.gz`), status, run, sizes, created by and at |

The instance's Linux user, database, Postgres role, systemd unit and vhost names are all derived from its id, and each repository's checkout and key from the repository's id. See [server-layout.md](server-layout.md).

**Notification kinds** (M14). Failures are raised where a run fails; each success by its own job, once it has recorded the success.

| Kind | When | About | In the bell |
|---|---|---|---|
| `update_failed`, `update_succeeded` | An update (`instance_deploy`) failed, or succeeded (any trigger, creation included) | instance | failed only |
| `backup_failed`, `backup_succeeded` | A backup failed, or succeeded (scheduled or manual) | instance | failed only |
| `restore_failed`, `restore_succeeded` | A restore failed, or succeeded | instance | failed only |
| `removal_failed` | An instance's removal failed | instance | yes |
| `bootstrap_failed`, `server_ready` | A server's bootstrap failed, or succeeded | server | failed only |
| `server_unreachable`, `disk_high`, `memory_high`, and their recoveries `unreachable_resolved`, `disk_resolved`, `memory_resolved` | Server problems; `server_problems` on a destination takes all six | server | yes |

Rows from before M14 keep their kind `run_failed`, and stay in the bell.

## Roles

| Action | owner | admin | developer |
|---|---|---|---|
| See the team, its members and its servers | yes | yes | yes |
| Invite, change roles, remove members | yes | yes, except owners | no |
| Grant or remove the owner role | yes | no | no |
| Add, edit, bootstrap and delete servers | yes | yes | no |
| Rename or delete the team | yes | no | no |
| See instances, repositories, updates, backups | yes | yes | yes |
| Create an instance | yes | yes | no |
| Attach, change, reorder, detach repositories; Update now; copy a database | yes | yes | no |
| Change an instance's domain | yes | yes | no |
| Switch Production on or off | yes | no | no |
| Remove an instance | yes | yes, if not production | no |
| Back up an instance, download a backup | yes | yes | no |
| Restore a backup into an instance | yes | no | no |
| See a repository's webhook secret | yes | yes | no |
| See the Odoo configuration and Python requirements | yes | yes | masked |
| Change them | yes | yes, production included | no |
| Open a shell | yes | yes | yes, if not production |
| See caught mail | yes | yes | yes, only when not production |
| See the team's destinations (names, types, URL hints, events, last results) | yes | yes | no |
| Add, edit, test and delete destinations | yes | no | no |

No role ever sees a destination's full URL or secret after saving.

**Masked** means every value in `odoo.conf` whose key contains `pass`, `secret`, `token` or `key` (case-insensitive) reads `********`.

A team always keeps at least one owner. Anyone may leave a team, except its last owner.

## Rules

- **Creating an instance** stores it (`creating`) with its ports and queues an update with trigger `create`. The answer carries the `admin` password once. It is random, kept encrypted on the update only until its run ends, whatever the outcome, and passed to the playbook in `vars.json`; it is never in a job payload or a log, and never shown again. On success the instance is `running`. On failure it is `failed`, and the next Update now creates the database again, with a new password, until one exists.
- **An update converges the instance to its repositories:** the attached ones, in order, each at its target. A create, an Update now or a copy brings every repository to its branch head; a push moves only the pushed repository, to the pushed commit, and the others stay at their deployed commits. After a successful update each repository's target is its deployed commit, unless it got a new target while the update ran.
- **What queues an update:** creating (`create`); Update now (`manual`, or `repository` while a newly attached repository waits to be deployed); detaching a deployed repository, reordering, or changing a deployed repository's branch, which resets that repository's target (`repository`); a push to a repository's branch with Update on push on (`push`; a newer push joins a queued one); a copy (`copy`); changing the domain (`domain`); switching Production (`production`). Attaching a repository queues nothing, nor does changing the branch of one never deployed. A change to an instance with no database yet is only stored: the update that creates the database applies it.
- **Editing a server** (owners and admins) changes its name, host, SSH port or SSH user, never while one of its runs is queued or running. A new host, port or user clears the trusted and the scanned host key and makes it `new`: it is scanned, its fingerprint confirmed and bootstrapped again, as a new server is, and the old key is never trusted for the new connection. "This server" edits only its name.
- **Nothing runs on a `new` server:** while a server is `new`, its instances get no update, settings run, restart, backup, restore or removal (409, `server_not_ready`).
- **A repository's branches** are listed from the control plane before anything deploys: a public HTTPS repository by git's smart HTTP protocol, and an attached SSH repository by `git-upload-pack` over SSH with its deploy key, both under the destinations' address rules. The deploy key reaches disk only in a private temporary folder for the length of the listing. Branch names only, sorted, at most 500, with the default from `HEAD`.
- **One run at a time per server.** Updates of an instance queue behind each other. A restore answers 409 while an update, a settings run or a restart of the instance is queued or running.
- **Settings files:** each instance has its Odoo configuration (its own lines of `odoo.conf`) and its Python requirements (`requirements.txt`), each a text with versions.
  - **Saving** (owners and admins, production included) checks the text against the playbook's rules ("The instance's settings" in [playbook-contract.md](playbook-contract.md)) plus type checks of known options, and refuses it with each problem's line and key, never a value. Zillsh's managed options can't be set; `workers` can, and replaces Zillsh's.
  - A save names the applied version it started from; another one is refused, so two editors never overwrite each other. Nothing may run on the instance meanwhile, and it must have a database. Unchanged text stores nothing.
  - Otherwise a `pending` version is stored and `instance_configure` applies it, with the other file as applied, and restarts Odoo. Success makes it `applied`, the current file, and refreshes the managed configuration. Failure makes it `failed` with the run's error: the playbook put the previous files back.
  - **Rollback** saves an older version's text as a new version.
  - **Restart** (the roles of Update now) runs `instance_configure` with both files as applied, which restarts Odoo and changes nothing else. Like a save, it needs a database and nothing running on the instance; while it is queued or running, saves, restores and other restarts wait.
  - **Every update** passes both current files. While mail is caught, `odoo.conf`'s `smtp_*` lines are left out of every run; they stay stored, and the update that switches Production on applies them.
  - Developers read `odoo.conf` masked. At most 50 versions are kept per file, the applied one always among them.
- **Module upgrade:** `none` restarts only, `all` runs `-u all`, a list runs `-u` on those modules that are installed and reports the others as skipped. Nothing is ever installed by an update.
- **Repositories:** at most one Enterprise repository per instance, its branch the instance's Odoo version, with no position. Reordering takes every Addons repository's id, each once. Update on push defaults to on, or off for a production instance.
- **The push webhook** (`POST /webhooks/repositories/:repositoryId`) checks GitHub's `X-Hub-Signature-256` against the repository's secret, with a constant-time comparison, before it reads anything else. A bad or missing signature gets 401 and creates nothing. A push to another branch, a branch deletion, or a push while Update on push is off is ignored.
- **Copying a database:** the source is another instance of the team, on the same server, at the same Odoo version, with a database. The target is never production. The copy is neutralized and its mail is caught.
- **Production:** daily scheduled backups, mail sent, no Mail tab, no shell for developers. Off production, mail goes to the server's mail catcher. A production instance only takes its own backups on restore.
- **Removing** runs `instance_remove`, then deletes the instance with its repositories, updates and settings versions. Its backups and activity stay. Removing a production instance takes its name, typed. A removal that fails, or that a restart of Zillsh cuts off, leaves the instance `failed`, to remove again.
- **Destinations:** a notification goes to every destination of its team that takes it: its kind is among the destination's events, or it is a server problem and `server_problems` is ticked. With Production only on, an event about an instance passes only if that instance has Production on when the event is raised; server events always pass. Each delivery is a job of its own, tried 3 times; the last failure is recorded on the destination, and a later success doesn't clear it. In production the URL must use HTTPS and none of its host's addresses may be private, loopback, link-local, multicast, reserved or special-purpose, nor such an IPv4 address inside IPv6 (mapped, NAT64 or 6to4), checked on save and on every send; the host is resolved once and the connection goes to the address checked, with no redirects and a 10 s timeout. Development allows any address.
- **Instance status follows its runs:** an update makes it `creating` (no database yet) or `updating`; a success makes it `running`; a failure leaves it `running` if it had a database, else `failed`. A failed removal makes it `failed`; removing it again finishes the job.
