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
| **Invite** | A single-use link that adds one person to a team with one role, valid 7 days. It ends sooner when the member who made it leaves or is removed, or gets a role that may not make it |
| **Server** | A machine Zillsh manages over SSH: **added** by its address, or **created** at a provider (M23) |
| **Provider** | Hetzner Cloud or DigitalOcean, where Zillsh creates a server's machine with the team's token (M23, [decision 0012](../decisions/0012-owner-batch-2026-12-14.md)) |
| **Machine** | The virtual server a provider runs for a created server: Hetzner's server, DigitalOcean's Droplet. Has its own **firewall**, letting in only SSH (22), HTTP (80) and HTTPS (443) |
| **Region** and **size** | Where a provider runs a machine (Hetzner's location, DigitalOcean's region) and what it gets (Hetzner's server type, DigitalOcean's size). Zillsh offers sizes of at least 2 GB of memory sold in the region, and Ubuntu 24.04 only |
| **Instance** | One Odoo installation on a server: its own Linux user, venv, database, `odoo.conf`, unit and site. A record of its own in a team |
| **Production** | An instance's switch. On: mail is sent, a backup runs daily, and the stricter rules apply. Off: mail is caught, and no backups are scheduled |
| **Edition** | *Enterprise* when an Enterprise repository is attached, otherwise *Community*. Derived, never stored |
| **Repository** | A git repository attached to an instance, with its URL, branch, kind (*Addons* or *Enterprise*), position, deploy key and Update on push switch |
| **Submodule key** | A team's key for one private Git submodule: its repository's SSH URL and an ed25519 pair. A repository uses only the submodule keys it chose ([decision 0018](../decisions/0018-submodule-keys.md)) |
| **Update** | One pull-and-restart of an instance. Each has a trigger, the commits it deployed, a module upgrade choice, and a run with status and log |
| **History** | An instance's updates, backups and restores in one list, newest first, each opening its log (T-121). The dashboard's History tab, once Updates: an update is still only a pull-and-restart |
| **Run** | One playbook execution against a server, such as a bootstrap or an update. Has a status and a log |
| **Odoo configuration** | The instance's own lines of `odoo.conf`, kept as a text file with versions |
| **Python requirements** | The instance's own `requirements.txt`, kept as a text file with versions |
| **Settings version** | One saved state of either file: `pending` while its run applies it, then `applied` or `failed`. The current file is the latest applied version |
| **Domain** | A host name an instance answers at, with its own certificate. Each instance has a **main domain**, its host name and URL; any other domain either serves Odoo or **redirects** (a 301) to the main one ([decision 0009](../decisions/0009-domains.md)) |
| **Domains run** | A run of `instance_domains`: applies an instance's domains (its site, certificates, renewals) in seconds, or in the cluster within about a minute while a certificate is missing, without restarting Odoo |
| **Check DNS** | Zillsh asks a domain, from the control plane, whether it reaches its instance. A domain whose every address is Cloudflare's is **behind Cloudflare's proxy** |
| **Challenge** | How Let's Encrypt checks a domain before it issues a certificate: `http`, over HTTP to the domain, or `cloudflare`, through a TXT record in its zone at Cloudflare, with the team's Cloudflare token ([decision 0012](../decisions/0012-owner-batch-2026-12-14.md), M21) |
| **Integration** | A team's token for another service, kept encrypted ([decision 0012](../decisions/0012-owner-batch-2026-12-14.md)): its **Cloudflare token**, and since M23 its **Hetzner** and **DigitalOcean** tokens, one of each |
| **Stopped** | An instance's status after **Stop**: its Odoo shut down and its unit disabled, its site answering Zillsh's 503 page, until **Start** ([decision 0010](../decisions/0010-instance-tools.md)) |
| **Instance size** | One day's reading of an instance's database and filestore sizes, for the Database tab's chart |
| **Backup** | A stored copy of an instance's database and filestore, or of its database only (T-124), in one backup storage, with a record of the version, code and settings it ran. It can be exported as Odoo's own zip, and start a new instance |
| **Restore** | A backup's database and filestore put into an instance in place of its own, by a run of `instance_restore`. Recorded with its instance and the backup it restored (T-121) |
| **Backup storage** | Where backups go ([decision 0011](../decisions/0011-backup-storages.md)): an **S3** bucket, an **SFTP** server, or a **server folder**, a folder on one of the team's servers that Zillsh sets up for SFTP. A team has several; one is its **default** |
| **Default storage** | The team's backup storage that every instance without one of its own backs up to. The team's first storage becomes it |
| **Notification** | Something a team should know: a failed run, a server down or recovered, high disk or memory, and since M14 a success (an update, backup or restore succeeded, a server ready). Successes reach destinations, never the bell. Read state is per user |
| **Destination** | Where a team's notifications are sent: a Slack-format or signed JSON webhook, with the events it takes. Replaces the team's single webhook (M14) |
| **Alert** | An open problem on a server (unreachable, disk, memory), raised once and resolved once |
| **Login link** | A signed link, valid 60 seconds and used once, that logs a person in to an instance's Odoo as one of its users, without that user's password (M22). Signed with Zillsh's **login key**; the `zillsh_login` module on every server checks it |
| **Odoo user** | A user of an instance's Odoo database (`res_users`), never a Zillsh user: **internal**, or **portal** when Odoo marks it shared. Read from the database when asked, never stored |

## Entities

```mermaid
erDiagram
  TEAM ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : has
  TEAM ||--o{ SERVER : owns
  TEAM ||--o{ INSTANCE : owns
  TEAM ||--o{ BACKUP_STORAGE : owns
  INSTANCE }o--o| BACKUP_STORAGE : "picks, else follows the default"
  SERVER |o--o| BACKUP_STORAGE : "holds a server folder"
  TEAM ||--o{ DESTINATION : "notifies through"
  SERVER ||--o{ INSTANCE : hosts
  INSTANCE ||--o{ REPOSITORY : "has attached"
  TEAM ||--o{ SUBMODULE_KEY : "has"
  REPOSITORY }o--o{ SUBMODULE_KEY : "chose"
  INSTANCE ||--o{ UPDATE : has
  UPDATE ||--|| RUN : "runs as"
  INSTANCE ||--o{ SETTINGS_VERSION : has
  SETTINGS_VERSION |o--o| RUN : "applied by"
  INSTANCE |o--o{ BACKUP : has
  INSTANCE ||--o{ RESTORE : has
  BACKUP |o--o{ RESTORE : "restored by"
  RESTORE ||--|| RUN : "runs as"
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
| Server | team, name (unique in the team, ignoring case, when edited), kind (`ssh`, or `cluster` for the Kubernetes cluster Zillsh runs in: one at most, across all teams, with no host, user or keys), host, SSH port, SSH user, private key (encrypted), public key, host key (trusted), scanned host key (offered, not yet trusted), status (`new`, `creating`, `bootstrapping`, `ready`, `unreachable`, `failed`), facts reported by bootstrap (for a cluster, by its check: versions, and whether file locks work on its storage), this server (the machine Zillsh runs on: true for one server at most, across all teams). **Created at a provider** (M23): provider (`hetzner` or `digitalocean`; none for a server added by its address), provider id (the machine's id there, recorded the moment it exists), provider firewall id (likewise), region, size, host private key (the private half of the ed25519 host key Zillsh made for it, encrypted, kept only until the machine is created) |
| ThisServerKey | a single row: SSH user, SSH port, private key (encrypted), public key, host key (trusted). Written by the installer (`node dist/cli.js this-server-key`) when it allows adding the machine Zillsh runs on. Only the first account, the one setup made, adds it, to a team it is an owner or admin of. That team gets a Server whose host is the API's `ZILL_THIS_SERVER_HOST` (`host.docker.internal` in Docker mode, `127.0.0.1` in a native install) and a copy of this key; deleting that server frees it for any team |
| LoginKey | a single row: Zillsh's Ed25519 login key, private key (PKCS #8, encrypted), public key (base64 of its 32 bytes), created at. Made on first need; two at once end with one. Only the public key leaves the control plane, to every deploy and configure as `zill_login_public_key` |
| Run | server, playbook, status (`queued`, `running`, `success`, `failed`), log, result, created by, created, started and finished at |
| Instance | id (8 lowercase letters and digits), team, name (`^[a-z][a-z0-9-]{0,30}[a-z0-9]$`, unique in the team, never changed), server (one of the team's `ready` servers, never changed), Odoo version (`16.0` to `19.0`, never changed), domain (its main domain when that isn't `<name>.<team base domain>`, else null), host name (its main domain's name, kept in step with it; at creation the domain given, or `<name>.<team base domain>`), production, language (an Odoo language code, default `en_US`), country (ISO 3166 alpha-2, or empty), demo, status (`creating`, `updating`, `running`, `stopped`, `failed`, `removing`), HTTP and gevent ports (unique per server, from 8100; none in the cluster), in the cluster its volume's size (1 to 1000 GB, 10 by default, never changed) and what runs there (its release, commits, Odoo's commit and the git hosts' keys; [cluster-layout.md](cluster-layout.md)) and its database's name (none: `zill_<id>`, as always on a server; a restore or a copy gives it another), current update (the latest successful one), managed configuration (the masked, Zillsh-managed part of `odoo.conf`, as the last update, settings run or restart reported it), login ready (its `odoo.conf` has the login lines, as the last deploy or configure reported; false until one did, M22), its latest restart, Stop or Start run, its latest domains run, backup storage (the one it picked; none: it follows the team's default), created at |
| InstanceSize | instance, day (UTC), database bytes, filestore bytes, read at; one per instance and day, kept 90 days, deleted with the instance |
| Domain | instance, name (a lower-case host name, unique across Zillsh, no wildcard), main (exactly one per instance), redirect (never on the main domain), certificate (`none`, `issued` or `failed`, as the last update or domains run reported it), certificate expires at (from the run, then the daily probe), certificate error (certbot's message, or cert-manager's: why it failed, or why a renewal failed), certificate challenge (`http` or `cloudflare`: how certbot last got or renewed the certificate; none without one), expiry warned for (the expiry `certificate_expiring` was last raised for), check (the last Check DNS: result, addresses, message, proxied, hint) and checked at, created at. At most 20 per instance |
| TeamIntegration | team, kind (`cloudflare`, `hetzner` or `digitalocean`; one per team and kind), token (encrypted, never returned), tested at, test error (why the last test failed; none when it passed), zones (Cloudflare: the zone names the last test found), added at (when this token was added or replaced) |
| Repository | id (8 lowercase letters and digits, unique across Zillsh), instance, kind (`addons` or `enterprise`), position (1, 2, … among the instance's Addons repositories; none for Enterprise, which always comes last), URL (SSH or public HTTPS), name (derived from the URL's path, for example `acme/addons`), branch (a git branch; for Enterprise always the Odoo version), deploy key (an ed25519 pair: public part, private part encrypted; unused for HTTPS), webhook secret (encrypted), Update on push, deployed commit, its first line and when (empty until an update includes it), target (the commit the next update brings it to; empty means the branch head), requirements (its `requirements.txt` at the last update), created at; the submodule keys it chose, by id, none by default |
| Submodule key | id, team, URL (SSH), address (the URL as submodules' are compared: user, host, port and path; unique in the team), key pair (ed25519: public part shown, private part encrypted and never returned), created at |
| Update | id, instance, run (which holds status, log, times and who queued it), trigger (`create`, `manual`, `push`, `repository`, `copy`, `domain`, `production`), upgrade (`none`, `all`, or a list of module names), database (`create`, `keep`, `copy`, or `restore` for an instance started from a backup, T-124), copy from (the source instance of a copy), backup (the backup a `restore` starts from; none once deleted), to heads (whether it brings every repository to its branch head), admin password (for a create: random, encrypted, and only until its run ends), repositories (what it deployed: per repository its id, name, branch, commit and commit message), duplicates (modules found in more than one repository), skipped upgrades, created at |
| SettingsVersion | id, instance, kind (`odoo_conf` or `requirements`), text (the whole file; `odoo_conf` encrypted, `requirements` plain), status (`pending`, `applied`, `failed`), run (its `instance_configure` run), error (why the run failed), created by, created at. At most 50 per instance and kind |
| Notification | team, kind (below), severity (`info`, `warning`, `critical`, `resolved`), message, link, the instance it is about (no foreign key; null for server events), created at; reads per user |
| Destination | team, name (1 to 60 characters, unique in the team), type (`slack` or `webhook`), URL (at most 500 characters, encrypted, never returned), URL hint (scheme, host and the URL's last 4 characters, shown in its place), secret (`webhook` only: 32 random bytes as hex, encrypted, shown once when created), events (a non-empty set of the eleven kinds below plus `server_problems`), Production only (default off), last success at, last failure at and last error (a few words, never the URL, its query string or a response body), created at. At most 10 per team |
| Activity | team, kind (`update.*`, `instance.created`, `instance.production_changed`, `instance.restarted`, `instance.restart_failed`, `instance.stopped`, `instance.stop_failed`, `instance.started`, `instance.start_failed`, `instance.logged_in`, `instance.removal_*`, `instance.removed`, `repository.attached`, `repository.detached`, `submodule_key.added`, `submodule_key.deleted`, `settings.*`, `backup.*`, `restore.*`, `server.*`, `alert.*`, `member.*`; the list is in [events.md](../api/events.md)), instance, related instance, server, actor, message, link, created at; kept 90 days. Every event worth showing a person, and the stream's replay source |
| Alert | server, kind (`unreachable`, `disk`, `memory`), opened at, resolved at; one open per server and kind |
| Metric | server, instance id (null for the server itself), time, load, memory, disk, CPU seconds, the server's CPU count; kept 7 days |
| BackupStorage | team, name (1 to 60 characters, unique in the team), kind (`s3`, `sftp`, `server_folder`), default (at most one per team, kept by the database), status (`untested`, `setting_up`, `ready`, `failed`, `removing`), retention: daily, weekly and monthly counts (7, 4, 3), created at. **s3:** endpoint, region, bucket, path prefix, access key, secret key (encrypted). **sftp:** host, port, user, path, host key (recorded by its first successful test), key pair (ed25519, private part encrypted), password (encrypted, used instead of the key when set). **server_folder:** server (one folder per server), folder, path (the backups' folder as its SFTP user sees it, `/backups`, once set up), key pair, its latest `backup_folder` run |
| Backup | team, instance (null once removed), the instance's id, name and host name (kept after removal), storage (the one that holds it), kind (`scheduled`, `manual`), filestore (whether it holds the filestore too; T-124), key (S3: `<prefix>/<team>/<instance id>/<UTC time>`; SFTP and server folders: `<team>/<instance id>/<UTC time>` under the storage's path; holding `database.dump`, `filestore.tar.gz` unless database only, and `odoo.zip` once exported), status, run, sizes, its record (T-124, taken when queued: Odoo version, repositories in order with URL, kind, branch and commit, odoo.conf encrypted, requirements.txt; none before T-124, whose successful ones got the version from their run), the zip's size and its latest `backup_export` run, created by and at |
| Restore | instance (deleted with it), backup (the one it restored; none once that backup is deleted, and the restore stays), run (its `instance_restore` run: status, log, times), created by and at. Restores from before T-121 have none: nothing recorded which backup they restored |

The instance's Linux user, database, Postgres role, systemd unit and vhost names are all derived from its id, and each repository's checkout and key from the repository's id. See [server-layout.md](server-layout.md).

**Notification kinds** (M14). Failures are raised where a run fails; each success by its own job, once it has recorded the success.

| Kind | When | About | In the bell |
|---|---|---|---|
| `update_failed`, `update_succeeded` | An update (`instance_deploy`) failed, or succeeded (any trigger, creation included) | instance | failed only |
| `backup_failed`, `backup_succeeded` | A backup failed, or succeeded (scheduled or manual) | instance | failed only |
| `restore_failed`, `restore_succeeded` | A restore failed, or succeeded | instance | failed only |
| `removal_failed` | An instance's removal failed | instance | yes |
| `domains_failed` | A domains run failed (a certificate that fails doesn't fail the run) | instance | yes |
| `certificate_expiring` | The daily probe read a certificate (in the cluster, from cert-manager) with fewer than 14 days left: renewal is failing. Once per domain until its expiry moves later. A warning | instance | yes |
| `bootstrap_failed`, `server_ready` | A server's bootstrap, or its creation at a provider, failed; or its bootstrap succeeded | server | failed only |
| `server_unreachable`, `disk_high`, `memory_high`, and their recoveries `unreachable_resolved`, `disk_resolved`, `memory_resolved` | Server problems; `server_problems` on a destination takes all six | server | yes |

Rows from before M14 keep their kind `run_failed`, and stay in the bell.

## Roles

| Action | owner | admin | developer |
|---|---|---|---|
| See the team, its members and its servers | yes | yes | yes |
| Invite, change roles, remove members | yes | yes, except owners | no |
| Grant or remove the owner role | yes | no | no |
| Add, create at a provider, edit, bootstrap and delete servers | yes | yes | no |
| Rename or delete the team | yes | no | no |
| See instances, repositories, updates, backups, their History | yes | yes | yes |
| Create an instance | yes | yes | no |
| Attach, change, reorder, detach repositories; Update now; copy a database | yes | yes | no |
| Restart, Stop and Start an instance | yes | yes, production included | no |
| See an instance's Odoo users, log in to its Odoo as one of them with a login link | yes | yes, production included | no |
| See an instance's log (older lines, search, download) and database details | yes | yes | yes |
| See an instance's domains, Check DNS | yes | yes | yes |
| Add, change and remove an instance's domains, renew a certificate | yes | yes, production included | no |
| Switch Production on or off | yes | no | no |
| Remove an instance | yes | yes, if not production | no |
| Back up an instance, download a backup, export it as Odoo's zip | yes | yes | no |
| Start a new instance from a backup | yes | yes | no |
| Restore a backup into an instance | yes | no | no |
| See backup storages and their public keys | yes | yes | yes |
| Add, change, test and remove backup storages; pick an instance's storage | yes | yes, production included | no |
| See a repository's webhook secret | yes | yes | no |
| See, add and delete the team's submodule keys, and choose a repository's | yes | yes | no |
| See the Odoo configuration and Python requirements | yes | yes | masked |
| Change them | yes | yes, production included | no |
| Open a shell | yes | yes | yes, if not production |
| See caught mail | yes | yes | yes, only when not production |
| See the team's integrations (kinds, last tests, zones), add, replace, test and remove a token; list a provider's regions and sizes | yes | yes | no |
| See the team's destinations (names, types, URL hints, events, last results) | yes | yes | no |
| Add, edit, test and delete destinations | yes | no | no |

No role ever sees a destination's full URL or secret after saving, or an integration's token.

**Masked** means every value in `odoo.conf` whose key contains `pass`, `secret`, `token` or `key` (case-insensitive) reads `********`.

A team always keeps at least one owner. Anyone may leave a team, except its last owner.

## Rules

- **Creating an instance** stores it (`creating`) with its ports and queues an update with trigger `create`. The answer carries the `admin` password once. It is random, kept encrypted on the update only until its run ends, whatever the outcome, and passed to the playbook in `vars.json`; it is never in a job payload or a log, and never shown again. On success the instance is `running`. On failure it is `failed`, and the next Update now creates the database again, with a new password, until one exists.
- **An update converges the instance to its repositories:** the attached ones, in order, each at its target. A create, an Update now or a copy brings every repository to its branch head; a push moves only the pushed repository, to the pushed commit, and the others stay at their deployed commits. After a successful update each repository's target is its deployed commit, unless it got a new target while the update ran.
- **What queues an update:** creating (`create`); Update now (`manual`, or `repository` while a newly attached repository waits to be deployed); detaching a deployed repository, reordering, or changing a deployed repository's branch, which resets that repository's target (`repository`); a push to a repository's branch with Update on push on (`push`; a newer push joins a queued one); a copy (`copy`); switching Production (`production`). Updates with trigger `domain` are from before T-084: domain changes now queue a domains run instead. Attaching a repository queues nothing, nor does changing the branch of one never deployed. A change to an instance with no database yet is only stored: the update that creates the database applies it.
- **Editing a server** (owners and admins) changes its name, host, SSH port or SSH user, never while one of its runs is queued or running. A new host, port or user clears the trusted and the scanned host key and makes it `new`: it is scanned, its fingerprint confirmed and bootstrapped again, as a new server is, and the old key is never trusted for the new connection. "This server" edits only its name.
- **Creating a server at a provider** (M23, owners and admins) needs the team's token for it. The name is a host name, unique in the team; the region and size are checked with the provider. Zillsh stores the server `creating`, host empty, user `root`, port 22, with its key pair and an ed25519 host key it made, trusted from the start, and queues a `server_create` run:
  - It builds the machine's cloud-config in the job, from the stored keys: root's authorized key and the host key, both halves. The cloud-config is never stored, logged or put in a job payload, and the host key's private half is deleted once the machine exists.
  - On Hetzner it creates the firewall first and the machine behind it; on DigitalOcean the Droplet first, then its firewall for it. Each id is recorded the moment the provider returns it. Every provider call has a time limit.
  - It waits up to 10 minutes for the machine to run with a public IPv4 address, recorded as the host, then up to 5 minutes for SSH to answer as root with that host key, then queues the bootstrap, as bootstrapping a server does.
  - **If it fails,** the server is `failed` and its log names the step. Bootstrap (Retry) creates again, from where it stopped: a recorded firewall or machine is never created twice, and a recorded machine that is gone fails, saying so, rather than creating another. Until a creation succeeds, a created server can't be edited.
- **"This cluster"** ([decision 0017](../decisions/0017-instances-in-a-cluster.md)) is a server of kind `cluster`, which one team at a time has, once the operator set it up. As with "This server", only the first account adds it, to a team it is an owner or admin of. Nothing reaches it over SSH: it has no metrics of its own and no backup folder, and only its name can be edited. It is `unreachable` once Kubernetes hasn't answered for two minutes in a row, with the alert a server raises, and `ready` at the next answer. A `cluster_check` run takes the place of a bootstrap: it goes through everything an instance will need, names all that is missing, and makes it `ready` or `failed`. It can be run again.
- **An instance in the cluster** (T-133) has the same life as on a server: create, update, settings, restart, stop, start, domains, back up, restore, copy, start from a backup, remove, with the same updates, runs, History and alerts. What needs a server (keeping parts at removal) is refused, and the instance says so. Login links are off while its storage's file locks fail, or Zillsh doesn't know. Its log, web shell, metrics and sizes are its Odoo pods' (T-140): the log goes with its pod, and without metrics-server CPU and memory are unavailable, not zero. Runs wait for each other per instance, not per server; a copy also waits for its source's, and holds them up. New data are filled beside the old ones, which go once Odoo has answered on the new. Off production its mail goes to the cluster's mail catcher; without one it can't send any. What it looks like there is in [cluster-layout.md](cluster-layout.md).
- **Removing a server** Zillsh created can also **delete its machine**: the machine, then its firewall, after the server is removed. If the provider refuses or doesn't answer, the server is removed all the same and the answer names the machine and firewall left to delete by hand.
- **Removing an integration** for a provider is refused while servers created through it exist (409, with how many).
- **Nothing runs on a `new` server:** while a server is `new`, its instances get no update, settings run, restart, Stop, Start, domains run, backup, restore or removal (409, `server_not_ready`).
- **Stop and Start** ([decision 0010](../decisions/0010-instance-tools.md)), for the roles of Restart:
  - Stop runs `instance_stop`: Odoo stops, its unit is disabled so a reboot doesn't start it, and its site answers every domain with Zillsh's 503 page. The instance is `stopped` once the run succeeds. Start runs `instance_start`, and the instance is `running` once it succeeds, or for a stopped instance once it ends at all, unless its server couldn't be reached: the playbook re-enables Odoo before it waits for it. Both need a database and nothing running on the instance, and count as running on it while queued or running.
  - **While stopped,** nothing that would start Odoo or needs it runs: updates, settings changes, restarts and the web shell answer 409 `stopped`, "Start the instance first". A push is skipped, its commit kept as the repository's target, with `update.skipped` in Activity. Backups (the schedule's too), restores (which leave it stopped), domain changes (its site keeps the 503 page) and removal work.
- **Database sizes:** once a day, each instance with a database gets a reading: `pg_database_size` as its own role, and `du -sb` of its filestore at idle priority, over SSH or in the instance's pod. One per instance and UTC day, kept 90 days. A failed reading is skipped and logged, never notified. A stopped instance in the cluster has no reading. The Database tab shows the last 30 days.
- **Login links** (M22): owners and admins list an instance's active Odoo users (never the system or public user, at most 1000) and get a link for one of them, checked against the database again at that moment. Activity records `instance.logged_in`, "Ada logged in to shop as admin"; the link itself is in the answer only. A link needs a database, Odoo running (not stopped, and no update, restore, settings run, restart, Stop or Start running) and the instance login ready: [the API's README](../api/README.md#instances) has the refusals in order. A restore keeps login ready, since it never touches `odoo.conf`.
- **Domains** ([decision 0009](../decisions/0009-domains.md)):
  - A domain's name is unique across Zillsh: no two instances, of any team, share one. None is Zillsh's own host name, `ZILL_PUBLIC_URL`'s: that address is the dashboard's alone. An instance has at most 20, and always one main domain, which serves Odoo and is its host name; making another domain main changes the host name at once. The main domain can't redirect or be removed.
  - Every change and every renewal queues a domains run, never while anything runs on the instance (409 `busy`), and never automatically: Let's Encrypt allows about 5 failed validations per name per hour. Before the instance has a database a change is only stored, and the update that creates the database applies it. Updates and settings runs pass every domain too.
  - A certificate's state comes from updates and domains runs only. One that fails leaves its domain served over HTTP, with certbot's message, and the run succeeds; a renewal that fails keeps the previous certificate. Renew certificate asks again.
  - **Check DNS** fetches `http://<domain>/.well-known/zillsh-check` from the control plane under delivery's address rules (in the cluster, internal networks' addresses are allowed), and stores `points_here`, `elsewhere`, `not_found`, `private` or `error`.
  - **The daily expiry probe** reads each issued certificate's expiry from the domain itself (TLS on port 443, same address rules), for teams on Let's Encrypt.
  - **In the cluster** (T-136), cert-manager gets and renews the certificates, with the issuer the operator named, whatever the team's certificate setting. Its word is the certificate's state, reason and expiry. A certificate that comes after its run ended queues a domains run by itself, the one exception to "never automatically". Renew is refused for a domain that has one.
- **A repository's branches** are listed from the control plane before anything deploys: a public HTTPS repository by git's smart HTTP protocol, and an attached SSH repository by `git-upload-pack` over SSH with its deploy key, both under the destinations' address rules. The deploy key reaches disk only in a private temporary folder for the length of the listing. Branch names only, sorted, at most 500, with the default from `HEAD`.
- **One run at a time per server.** Updates of an instance queue behind each other. A restore answers 409 while an update, a settings run, a restart, a Stop or a Start of the instance is queued or running.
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
- **Submodule keys** ([decision 0018](../decisions/0018-submodule-keys.md)): one per submodule repository in a team, however its URL is written. A run gets only the keys its repositories chose. A submodule that no chosen key fits is fetched with the repository's own key. Choosing or deleting a key queues nothing. A key that repositories chose is deleted only when confirmed (409 `in_use` names their instances), and leaves their choices. A backup records the choice by the keys' ids, never a key, and a new instance from it keeps those the team still has.
- **The push webhook** (`POST /webhooks/repositories/:repositoryId`) checks GitHub's `X-Hub-Signature-256` against the repository's secret, with a constant-time comparison, before it reads anything else. A bad or missing signature gets 401 and creates nothing. A push to another branch, a branch deletion, or a push while Update on push is off is ignored.
- **Copying a database:** the source is another instance of the team, on the same server, at the same Odoo version, with a database. The target is never production. The copy is neutralized and its mail is caught.
- **Production:** daily scheduled backups, mail sent, no Mail tab, no shell for developers. Off production, mail goes to the mail catcher of the server or the cluster. A production instance only takes its own backups on restore.
- **Removing** runs `instance_remove`, then deletes the instance with its repositories, updates, settings versions and size readings. Its backups and activity stay. Removing a production instance takes its name, typed. A removal that fails, or that a restart of Zillsh cuts off, leaves the instance `failed`, to remove again.
  - **Its choices** (T-089), all off by default: keep the database (renamed `zill_<id>_removed_<yyyymmdd>`, owned by `postgres`), keep the filestore (moved to `/opt/zill/removed/<id>-<yyyymmdd>/filestore`, root's), take a final backup first, delete its backups. Activity and the run's log name what was kept.
  - **A final backup** needs a ready backup storage (the instance's, else the default) and a database, and can't go with deleting the backups. It runs first, in the removal's turn on the server; if it fails, nothing is removed and the instance goes back to the status it had. It is a `manual` backup and stays.
  - **Deleting its backups** happens once the removal succeeded: their files, then their records, from each storage that holds some. If a storage refuses, they stay, and the log says so.
- **Backup storages** ([decision 0011](../decisions/0011-backup-storages.md)):
  - **The default:** a team with storages always has exactly one. The first storage added becomes it; another becomes it when asked, which moves every instance that follows the default. It can't be unset, only moved (409 `default`).
  - **An instance's storage:** the one it picked, else the default. Its backups (scheduled, manual, a removal's final one) go there. Changing it queues nothing; backups made before stay where they are, and each backup is restored, downloaded and deleted from its own storage. Only a `ready` storage takes backups.
  - **S3** takes a test write before it is saved, as before M19, and is `ready`.
  - **SFTP** gets its own ed25519 key, whose public part the owner adds on the SFTP server, or logs in with a password instead. It is `untested` until Test connection succeeds: the first success records the server's host key (ed25519, else ECDSA, else RSA), which every connection checks after, and makes it `ready`. A new host or port forgets the host key, and it is `untested` again.
  - **A server folder** is on one of the team's `ready` servers, one per server. Adding it runs `backup_folder` (`setting_up`), and it is `ready` once that succeeds, else `failed`, set up again by saving its folder. Backups reach it over SFTP as `zillsh-backup`, at the server's host and SSH port, checked against the server's recorded host key, so every instance's server must reach that port. Its folder can't change while it holds backups. A server can't be deleted while it holds one.
  - **Removing** follows decision 0011's point 9: refused while instances pick it (409 `picked`, with them), for the default while other storages exist (409 `default`), while it holds backups unless they are deleted with it (409 `has_backups`, with how many), and while a backup to it or its own run is queued or running (409 `busy`). S3 and SFTP go at once, their backups' files first; a server folder runs `backup_folder` absent (`removing`) and goes once that succeeds.
  - **Retention** applies per storage, to the instance's scheduled backups that storage holds. Zillsh reaches S3 with the AWS SDK and SFTP with rclone, its config, key and known_hosts in a private temporary folder removed after each use; a password reaches `rclone obscure` on its standard input. SFTP downloads stream through the API.
- **Backups as Odoo makes them** (T-124, [decision 0015](../decisions/0015-backups-like-odoo.md)):
  - **Database only:** Back up now may leave the filestore out; scheduled backups and a removal's final one never do. Restoring a database-only backup replaces the database and keeps the instance's filestore.
  - **The record** is taken when a backup is queued, from the instance's last successful update and its applied settings, and never shown but its Odoo version.
  - **Odoo's zip** is built from a full backup by a `backup_export` run, once: on the backup's instance's server, else the folder's own server for a server folder, else the team's oldest ready server. It is kept beside the backup and deleted with it.
  - **A new instance from a backup:** any successful backup of the team, on any of its ready servers. It takes the backup's version (refused if another is asked), its repositories at their commits with their deploy keys (one the team no longer holds over SSH is left out and named), and its settings. Its create update restores the backup instead of creating a database, upgrades nothing and makes no admin password; the database is neutralized unless the instance is production. Retried, it restores the same backup again. A backup without a record takes its instance's version, repositories and settings if that instance still exists.
- **Destinations:** a notification goes to every destination of its team that takes it: its kind is among the destination's events, or it is a server problem and `server_problems` is ticked. With Production only on, an event about an instance passes only if that instance has Production on when the event is raised; server events always pass. Each delivery is a job of its own, tried 3 times; the last failure is recorded on the destination, and a later success doesn't clear it. In production the URL must use HTTPS and none of its host's addresses may be private, loopback, link-local, multicast, reserved or special-purpose, nor such an IPv4 address inside IPv6 (mapped, NAT64 or 6to4), checked on save and on every send; the host is resolved once and the connection goes to the address checked, with no redirects and a 10 s timeout. Development allows any address.
- **Instance status follows its runs:** an update makes it `creating` (no database yet) or `updating`; a success makes it `running`; a failure leaves it `running` if it had a database, else `failed`. A successful Stop makes it `stopped`, and a Start `running` (above). A restore makes it `updating`, then `running`, or `stopped` again for a stopped one, or `failed`. A failed removal makes it `failed`; removing it again finishes the job; a removal stopped by its final backup puts back the status it had.
