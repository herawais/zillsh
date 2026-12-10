# M12: Instances first: design

Status: approved by the owner on 2026-12-10 ([decision 0004](../../decisions/0004-instances-first.md)).

**This text is the design.** There are no mockups. Build what it says. For anything it doesn't say, follow the kit and [apps/web/AGENTS.md](../../../apps/web/AGENTS.md). When you need a choice this text doesn't make, stop and ask the coordinator.

M12 covers the owner's four points:

1. The Overview is a dashboard.
2. Instances first: attach repositories to an instance.
3. `odoo.conf` and Python requirements are edited as files.
4. Every page uses the full width.

## Words

These replace the old terms in code, API paths, UI text and docs. *Project*, *branch* (as a record), *stage* and *build* go away everywhere.

| Term | Meaning |
|---|---|
| **Instance** | One Odoo installation on a server: its own Linux user, venv, database, `odoo.conf`, unit and site. A record of its own in a team |
| **Production** | An instance's switch. On: mail is sent, a backup runs daily, and the stricter rules apply. Off: mail is caught, and no backups are scheduled |
| **Edition** | *Enterprise* when an Enterprise repository is attached, otherwise *Community*. Derived, never stored |
| **Repository** | A git repository attached to an instance, with its URL, branch, kind (*Addons* or *Enterprise*), position, deploy key and Update on push switch |
| **Update** | One pull-and-restart of an instance. Each has a trigger, the commits it deployed, a module upgrade choice, and a run with status and log |
| **Odoo configuration** | The instance's own lines of `odoo.conf`, kept as a text file with versions |
| **Python requirements** | The instance's own `requirements.txt`, kept as a text file with versions |

## Model

### Instance

| Field | Rule |
|---|---|
| id | 8 lowercase letters and digits, as today. Every name on the server derives from it |
| team | Required |
| name | `^[a-z][a-z0-9-]{0,30}[a-z0-9]$`, unique in the team, set at creation and never changed |
| server | One of the team's `ready` servers, set at creation and never changed |
| odooVersion | `16.0`, `17.0`, `18.0` or `19.0`, set at creation and never changed |
| domain | Optional custom host name, lower-case, unique across all instances. When empty, the host name is `<name>.<team base domain>`. Creating an instance without a domain needs the team's base domain |
| hostName | Derived: the domain, or the default above |
| production | Boolean, chosen at creation |
| language, country, demo | Chosen at creation, then kept for display. `language` is an Odoo language code (default `en_US`). `country` is an ISO 3166 alpha-2 code or empty |
| status | `creating`, `updating`, `running`, `failed`, `removing` |
| ports | HTTP and gevent ports, unique per server, from 8100, as today |
| currentUpdate | The latest successful update |
| managedConf | The masked, Zillsh-managed part of `odoo.conf`, as the last run reported it (for display) |

### Repository

| Field | Rule |
|---|---|
| id | 8 lowercase letters and digits, unique across Zillsh. Names the checkout and key on the server |
| instance | Required |
| position | 1, 2, … within the instance. The Enterprise repository has no position: it always comes after the Addons repositories |
| kind | `addons` or `enterprise`. At most one `enterprise` per instance |
| url | SSH (`user@host:path` or `ssh://…`) or public HTTPS, checked by today's git URL rules |
| name | Derived from the URL's path, for example `acme/addons` |
| branch | A git branch name. For `enterprise`, always the instance's Odoo version, and not editable |
| deployKey | An ed25519 pair, generated when the repository is attached. Private part encrypted. Not used for HTTPS URLs |
| updateOnPush | Boolean. Default: on, or off when the instance is production |
| webhookSecret | Random, encrypted. Shown to owners and admins with the webhook URL |
| deployed | Commit, its first line, and when it was deployed. Empty until an update includes the repository |
| target | The commit the next update brings it to. Empty means the branch head |

### Update

| Field | Rule |
|---|---|
| instance, run | Required. The run holds status, log and times |
| trigger | `create`, `manual`, `push`, `repository` (attached, detached, reordered or branch changed), `copy`, `domain`, `production` |
| upgrade | `none`, `all`, or a list of module names |
| repositories | What it deployed: per repository, its id, name, branch, commit and commit message. Filled from the run's result |
| copyFrom | For `copy`: the source instance |
| created by, at | |

### Settings files (T-068)

Each instance has two files, each with versions.

| Field | Rule |
|---|---|
| kind | `odoo_conf` or `requirements` |
| text | `odoo_conf` is encrypted at rest. `requirements` is plain |
| status | `pending`, `applied`, `failed` |
| run, created by, at | |

The current file is the latest `applied` version. Rollback saves an older version's text as a new version. At most 50 versions are kept per kind and instance.

### Backups and activity

- **Backups lose their project.** The object key becomes `<prefix>/<team>/<instance id>/<UTC time>`. A backup of a removed instance keeps the instance's id, name and host name.
- **Activity loses its project and branch.** Kinds: `update.queued`, `update.started`, `update.succeeded`, `update.failed`, `instance.created`, `instance.production_changed`, `repository.attached`, `repository.detached`, `instance.removal_*`, `settings.*`, plus today's `backup.*`, `restore.*`, `server.*`, `alert.*` and `member.*`. `build.*` and `stage.changed` go away.
- **Live changes** carry `update` and `repository` instead of `build`.

### Roles

| Action | owner | admin | developer |
|---|---|---|---|
| See instances, repositories, updates, backups | yes | yes | yes |
| Create an instance | yes | yes | no |
| Attach, change, reorder, detach repositories; Update now; copy a database | yes | yes | no |
| Switch Production on or off | yes | no | no |
| Remove an instance | yes | yes, if not production | no |
| Restore a backup into an instance | yes | no | no |
| See the Odoo configuration and Python requirements | yes | yes | masked (below) |
| Change them | yes | yes, production included | no |
| Open a shell | yes | yes | yes, if not production |
| See caught mail | yes | yes | yes. The Mail tab exists only when not production |

**Masked** means every value in `odoo.conf` whose key contains `pass`, `secret`, `token` or `key` (case-insensitive) reads `********`.

## Behaviour

### Creating an instance

1. `POST` validates and stores the instance (`creating`) with ports.
2. It generates an admin password, then queues an update with trigger `create`.
3. It answers 201 with the instance, the update and `adminPassword`. The password is passed to the playbook in `vars.json`, under `no_log`, and is never stored, logged or shown again.
4. The update runs `instance_deploy` with `zill_database: create`. On success the instance is `running` and `instance.created` is recorded.
5. On failure it is `failed`, and "Update now" retries with `create` until a database exists.

### Repositories

- **Attaching** stores the repository with a new deploy key and **queues nothing.** The user adds the key, and the webhook if Update on push is on, to the git host. Then they press **Deploy it**, which queues an update with trigger `repository`.
- **Detaching** or **reordering** queues an update with trigger `repository`. So does changing a branch, which resets that repository's target to the new branch's head.
- **An update converges the instance to its repositories:** the attached ones, in order, each at its target. Repositories no longer attached are deleted from the server. A detached repository's modules stay installed in the database. The user uninstalls them in Odoo first.

### Updates

- **Push:** `POST /webhooks/repositories/:repositoryId` checks GitHub's `X-Hub-Signature-256` against that repository's secret. A bad or missing signature gets 401 and creates nothing. `ping` gets 200.
  - A `push` to the repository's branch, with Update on push on, sets that repository's target to the pushed `after` commit and queues an update with trigger `push` and upgrade `none`.
  - The other repositories stay at their deployed commits.
  - A push to another branch, or a branch deletion, is ignored.
- **Update now:** brings every repository to its branch head, with the chosen upgrade (default `none`).
- **One run at a time per instance:**
  - Updates queue behind a running one, as builds do today, and a newer push for the same repository replaces a queued one.
  - Configuration runs and restores answer 409 while anything runs on the instance.
- **Module upgrade:**
  - `none` restarts only.
  - A list runs `-u` on those modules. Modules that aren't installed are skipped and reported.
  - `all` runs `-u all`.
  - Nothing is ever installed by an update.

### Copying a database

"Copy database from…" makes this instance's database and filestore a neutralized copy of another instance's. The playbook's `copy` mode does it, as staging did.

- **The source:** another instance of the team, on the same server, at the same Odoo version.
- **The target:** this instance, which must not be production.
- **Upgrade:** chosen in the dialog, default `all`.
- **Recorded as** an update with trigger `copy`.

### Production

- **Switching it** (owners only) queues an update with trigger `production` and upgrade `none`, so mail catching and the Nginx site follow.
- **On:** the instance gets daily scheduled backups, the Mail tab disappears, and developers lose the shell.
- **Off:** mail goes to the mail catcher. Repositories attached from then on default to Update on push on.

### Domain

Changing the domain queues an update with trigger `domain` and upgrade `none`, which rewrites the site and asks for a certificate when the team uses Let's Encrypt.

### Removing

Removing runs `instance_remove` as today, then deletes the instance, its repositories, updates and settings files. Removing a production instance asks for its typed name.

## Server side (T-066)

`instance_deploy` and `instance_configure` change, and the other playbooks stay. [playbook-contract.md](../../architecture/playbook-contract.md) gets the exact variables. In short:

- **`zill_repositories`:** an ordered list of `{id, url, branch, commit, deploy_key, kind}`, which may be empty. It replaces `zill_repo_url`, `zill_repo_branch`, `zill_repo_commit` and `zill_deploy_key`.
  - Each repository is checked out in `/opt/zill/instances/<id>/repos/<repo id>/`, with submodules, using its own key at `.ssh/repo_<repo id>`.
  - Every repository is fetched before anything else changes. A fetch that fails, a missing deploy key for instance, fails the run, names the repository, and leaves the running instance untouched.
- **Addons path:** first the Addons repositories in order, each contributing every folder that directly holds modules (as today). Then the Enterprise repository. Then Odoo's own addons.
- **`zill_database`:**
  - `create` drops and creates the database and installs only `base`. It applies `zill_language`, sets the main company's country from `zill_country`, adds demo data when `zill_demo`, and sets the `admin` user's password from `zill_admin_password`.
  - `keep` leaves the data.
  - `copy` works as today.
  - Then `zill_upgrade` applies: `none`, `all`, or a list of modules.
  - Nothing installs modules automatically.
- **`zill_odoo_conf`** (text) replaces `zill_odoo_options`, and **`zill_requirements`** (text) replaces `zill_python_packages`. Each is validated as below, and both are tagged `!unsafe` like every variable.
- **The result** reports:
  - per repository: commit, first line, modules found, and its `requirements.txt` text
  - modules found in more than one repository
  - the database outcome (`created`, `kept`, `copied`)
  - modules skipped by the upgrade
  - the managed part of `odoo.conf` with `admin_passwd` masked

**Validating `zill_odoo_conf`:**
- Lines are `key = value`, comments (`;` or `#`) or blank. There are no section headers: Zillsh writes `[options]`.
- Keys follow today's name rules and today's refused names, and `smtp_*` while mail is caught. Values follow today's rules, `{` and `}` included.
- At most 64 KB.
- Messages name the line, never the value.

**Validating `zill_requirements`:** today's line rules, plus comment and blank lines, at most 100 requirement lines. Packages removed from it are uninstalled as today.

## API (T-067, T-068)

Every path is under `/teams/:teamId`, scoped to the team: another team's id gets 404. Lists are paginated, 25 to a page with `?page=` and `?q=`, as today.

| Path | What |
|---|---|
| `GET /instances` | Instances, each with what a card shows: status, production, edition, server name, version, host name, URL, memory used and limit, CPU % over the last 5 minutes, last backup (time and storage) and its first repository's branch and last deployed time |
| `POST /instances` | Create. Body: `name`, `serverId`, `odooVersion`, `domain?`, `production`, `language`, `country`, `demo`. Answers 201 `{instance, update, adminPassword}` |
| `GET /instances/:id` | One instance |
| `PATCH /instances/:id` | `domain` and `production`, by the roles above. Each queues its update |
| `DELETE /instances/:id` | Remove |
| `GET /instances/:id/repositories` | In order, the Enterprise repository last |
| `POST /instances/:id/repositories` | Attach: `url`, `kind`, `branch`, `updateOnPush`. Answers with the public key, webhook URL and secret |
| `PATCH /instances/:id/repositories/:repoId` | `branch` and `updateOnPush` |
| `DELETE /instances/:id/repositories/:repoId` | Detach |
| `PUT /instances/:id/repositories/order` | `{ids}`: every Addons repository's id, in the new order |
| `GET /instances/:id/updates`, `GET /instances/:id/updates/:updateId` | Updates, newest first, and one with its log |
| `POST /instances/:id/updates` | Update now: `{upgrade}`. Deploying a newly attached repository is an Update now |
| `POST /instances/:id/copy` | `{fromInstanceId, upgrade}` |
| `GET/PUT /instances/:id/settings/odoo-conf`, `…/settings/requirements` | The file (managed part, own text, pending version), and saving a new version (T-068) |
| `GET /instances/:id/settings/:kind/versions` | History (T-068) |
| `POST /webhooks/repositories/:repoId` | GitHub push, outside the team path |

The instance's logs, mail, shell, metrics and backups keep their endpoints, re-rooted under `/instances/:id` where they sat under a project.

## Screens

### The full-width rule (T-065)

Every page uses the content width of the app header: 1240 px, from the Zillsh mark's left edge to the user menu's right edge.

- **Forms and settings are two-column sections** (the kit's `FormSection`):
  - from the `lg` breakpoint: a grid of three columns
  - the left column holds the section's title and a one- or two-line description
  - the right two columns hold the fields in a card
  - below `lg` the two parts stack
  - sections are separated by a rule, with no gap cards
- **Fields** take the panel's width. Short related fields (soft and hard memory, for example) may sit two to a row.
- **The form footer** spans the content width. Its buttons sit at the right edge.
- **The danger zone** is the last section: title "Danger zone", a red-bordered panel.
- **Lists** don't change: the Builds tab, now the Updates tab, is the reference.
- **Narrow pages:** only `/login`, `/setup` and `/invite/…`. Dialogs keep their own sizes.
- **Loading skeletons** take the full width.

### Header

The Zillsh mark, then **Overview, Instances, Servers, Activity, Settings**. On the right: Live, the team switcher, the bell and the user menu, as today.

### Overview: the dashboard (T-071)

Top to bottom, at full width:

1. **Page header:** the team's name, plus a meta line with the instance and server counts.
2. **Stat tiles,** five in one row (two rows on small screens). Each tile has a label, a big number, and a small line under it; a tile links to its list. A tile whose state is bad shows its small line in red or amber, never the whole tile.

   | Tile | Big number | Small line | Links to |
   |---|---|---|---|
   | Instances | running | of total; failed in red | Instances |
   | Servers | ready | of total; unreachable in red | Servers |
   | Backups | production instances backed up in the last 26 hours | of production total; overdue in amber | |
   | Alerts | open | raised in the last 24 hours | Activity, filtered |
   | Updates | in the last 7 days | failed in red | |

3. **Two chart panels side by side:**
   - "Servers, last 24 hours": CPU % and memory % per server, as lines in 15-minute buckets, with a legend per server
   - "Updates, last 14 days": one bar per day, succeeded and failed stacked

   Both use recharts, already a dependency, styled like the Metrics tab.
4. **"Needs attention" (two-thirds) and "Recent activity" (one-third)** side by side.
   - Needs attention covers failed updates, failed instances, unreachable servers, open alerts and overdue backups: kind pill, details, since. When there is nothing, it reads "Nothing needs attention".
   - Recent activity shows the last 10 events and links to Activity.
5. **"Production instances":** the instance card (below) in a grid, for production instances only. With none, it shows an empty state that links to New instance.

### Instances list (T-069)

A `ListPage`.

- **Toolbar:** search, a Status filter, a **Cards / List** toggle (kept in `?view=`, cards by default), then the pager.
- **Primary action:** "New instance", for owners and admins.

**The instance card,** shared with the Overview:

- **Top line:** the name, as a link to the instance. Then a **Production** pill when production, and an **Enterprise** or **Community** pill. The status pill is on the right.
- **Meta line:** server name · Odoo 17.0 · host name.
- **Rows:**
  - **Last backup:** time ago and where it is stored (the team's storage endpoint host), or "Never" in amber for production.
  - **CPU:** a bar and % over the last 5 minutes.
  - **RAM:** a bar and % of the instance's memory limit, with "191 MB of 2 GB" on hover.
  - When there's no reading yet, a bar is empty and shows "–".
- **Footer:**
  - on the left, a branch icon with the first repository's `branch · updated 2 d ago`, or "No repository" when none is attached
  - on the right, **Mail** (not on production; opens the Mail tab) and **Open Odoo** (opens the instance's URL)
- **Grid:** two cards per row from `lg`, one below. 25 to a page.

**List view:** a table with Name, Status, Server, Version, Edition, Last update, Last backup, CPU and RAM. A row opens the instance.

### New instance (T-069)

A form page, "New instance", in sections:

1. **Instance:**
   - **Name:** shows the resulting host name live.
   - **Server:** ready servers only.
   - **Odoo version.**
   - **Domain:** optional, with "Leave empty for `<name>.<base domain>`".
2. **Production:** the switch, with what it changes in one line.
3. **Database:** Language (a select of Odoo's languages, default English (US)), Country (optional select) and Demo data (a checkbox, off by default).

After **Create instance**, a dialog shows the admin login (`admin` and the password) with copy buttons. It says this is the only time the password is shown. **Continue** opens the instance.

### The instance record (T-069, T-070)

- **Header:**
  - **Title:** the name.
  - **Pills:** Production, edition, status.
  - **Meta:** the URL as a link, server and Odoo version.
  - **Actions:** **Update now** (secondary) and **Open Odoo** (primary).
  - **"⋯" menu:** Copy database from… (not on production), Back up now, Restart, and Remove last, in red.
- **Tabs:** Overview, Repositories, Updates, Logs, Mail (not on production), Shell, Metrics, Backups, Settings.

**Update now** opens a dialog with the upgrade choice: "Don't upgrade modules" (default), "Upgrade these modules" (a text field of comma-separated names) or "Upgrade all modules". It tells the user an update restarts Odoo.

**Overview tab:**
- status, URL, edition, server
- last update (trigger, commits, when)
- last backup
- CPU and RAM bars as on the card
- the repositories, in order, with their deployed commits
- the instance's recent activity

**Repositories tab:**
- A secondary list in order: drag handle, name and URL, kind pill, branch, deployed commit and time ("Not deployed yet" before the first), and an Update on push indicator.
- A warning row appears above the list when the last update reported modules in more than one repository. It names them and the repository that wins.
- **Row "⋯":** Edit (branch and Update on push), Show deploy key and webhook, and Detach in red. Developers see the list without handles or menus.
- **"Attach repository"** is the tab's action:
  1. A dialog asks for the kind: **Addons** or **Odoo Enterprise**. For Enterprise, the URL is prefilled with `git@github.com:odoo/enterprise.git` and the branch is locked to the version.
  2. It then asks for the URL, the branch (text, default `main`) and Update on push.
  3. **Attach** turns the dialog into its second view:
     - the public deploy key with a copy button, plus "Add it to the repository as a read-only deploy key (GitHub: Settings → Deploy keys)"
     - when Update on push is on, the webhook URL and secret with copy buttons, plus "Content type `application/json`, push events only"
     - **Deploy it** (queues the update) or **Later**
- Dragging a row and dropping it saves the order and queues the update, after a confirm that says it restarts Odoo.

**Updates tab:** today's Builds design, renamed.
- **Columns:** Commit (the first repository's short commit and message, or "3 repositories"), Trigger, Upgrade, Status, Queued and Took.
- **A row opens the update:** per-repository commits, the upgrade choice, skipped modules, and the live log, as the build view does today.

**Logs, Mail, Shell, Metrics and Backups tabs:** today's content, re-rooted.

**Settings tab** (T-070), in sections:

1. **General:**
   - name, server and Odoo version, read-only
   - **Domain**, editable by owners and admins
   - **Production** switch, for owners only, with a confirm that names what changes
2. **Odoo configuration:** a code editor of the whole `odoo.conf`.
   - Zillsh's lines come first, greyed out and read-only, with a lock mark and a tooltip explaining why. Then the instance's own lines, editable.
   - Syntax highlighting for INI. Known keys get a hint on hover.
   - **"Review changes"** opens a side-by-side diff of the live file against the edit, at full width. There, **Apply and restart** saves (confirming first on production), and Back returns to the editor.
   - **"History"** lists versions: when, who, status (applied, failed, applying). Each one can be viewed, diffed against the current file, and restored with **Restore this version**, which goes through the same review.
   - **While a version is applying,** the editor is read-only and shows "Applying…" with a link to the run's log. The outcome shows in place, live.
   - **A failed version** shows its error and states that the previous file is still in place.
   - **Developers** see the file read-only, with secrets masked, and no buttons.
3. **Python requirements:** the same editor, review and history, for the instance's `requirements.txt`. Beside it, a read-only panel per attached repository shows that repository's `requirements.txt` from the last update.
4. **Danger zone:** Remove instance.

### Servers, team settings and the other forms (T-065)

Same content as today, laid out by the full-width rule.

## Tests

- **The API's deploy specs** are rewritten for instances, repositories, updates, copy and settings files. They keep checking everything they check today: deploy, backup and restore, configure and rollback, and `!unsafe`.
- **The browser suite's** `projects`, `pipeline` and `stages` projects become:
  - `instances`: create, attach a repository, deploy it, Update now
  - `production`: switch it, copy into a non-production instance
  - `settings`: the file editors
- `deploy`, `backups`, `devtools`, `instance` and `layout` follow the new pages. `layout.spec.ts` walks every new page and checks the full-width rule.
- **Test repositories** are served by the test server's git, as today. Enterprise is tested with a small stand-in repository of kind `enterprise` on a branch named after the version: the real one is private.

## Not in M12

- GitLab webhooks.
- A branch list read from the git host (the API image has no git).
- "Login as…" a chosen Odoo user.
- Custom Odoo forks.
- Grouping or tagging instances.
- Moving an instance between servers.
- Cloud providers.
- Migrating old projects.
