# Playbook contract

> **Status: proposal.** Build to it as written (open decision 3 in [open.md](../decisions/open.md)). The owner may change it.

The handshake between the **engine** (which calls playbooks) and the **ansible** area (which writes them).

**Written by the ansible area, read by the engine.** If the engine needs a new playbook, variable or result field, that is a task for the ansible area. The engine never calls anything that is not described here.

## How the engine runs a playbook

For every job the engine creates a **run directory** with mode 0700 in the system's temporary folder, and deletes it when the job ends, whether it succeeded, failed or timed out.

| File | Mode | Content |
|---|---|---|
| `inventory.yml` | 0600 | One host, named `server`, in the group `target` |
| `id_key` | 0600 | The server's SSH private key, decrypted for this run only |
| `known_hosts` | 0600 | The host key recorded when the server was added |
| `vars.json` | 0600 | Every variable for the playbook |
| `result.json` | 0600 | Written by the playbook on success. Its path is passed as `zill_result_file` |

The engine runs this command with the **Ansible project folder as its working directory**, so that `ansible.cfg` is loaded. In the repo that folder is `infra/ansible/`; the engine gets its path from `ZILL_ANSIBLE_DIR`.

```sh
ansible-playbook -i <run>/inventory.yml -e @<run>/vars.json playbooks/<name>.yml
```

The engine kills a run that exceeds its timeout (`ZILL_PLAYBOOK_TIMEOUT`, default 60 minutes: a first deploy on a busy server can spend 30 building Python packages) and records it as failed.

The inventory sets `ansible_host` (the server's address), `ansible_port`, `ansible_user`, `ansible_ssh_private_key_file`, and SSH arguments that point at the run's `known_hosts` with strict host key checking. The host's name is always `server`, never the address: Ansible treats a host named 127.0.0.1, localhost or ::1 as itself, and would then run `delegate_to: localhost` tasks on the server.

No variable is ever passed on the command line, because command lines are visible to other processes.

**Every variable is tagged `!unsafe`.** Ansible renders `{{ }}` and `{% %}` found in any variable it reads from `vars.json`, lookups included, and lookups run in the control plane: a value of `{{ lookup('pipe', 'id') }}` runs `id` there. A playbook cannot guard against it, since reading the variable renders it. So the engine tags the whole mapping. Ansible reads `vars.json` as YAML, of which JSON is a subset, so the tag goes before it and the rest stays JSON:

```json
!unsafe {"zill_instance_id": "k3x9m2pa", "zill_odoo_conf": "workers = 2\n", "zill_requirements": "phonenumbers==8.13.40\n"}
```

A tagged mapping is never rendered, nor anything inside it, so every string reaches the server as it was typed. The tag goes on the mapping, never on a single string: Ansible 2.22 reads a tagged scalar as if it were unquoted, so `!unsafe "17.0"` would be the number 17.0.

## Rules for every playbook

1. **Target:** `hosts: target`.
2. **Idempotent.** Running it twice, or again after a failure, is safe and ends in the same state.
3. **Inputs:** only the variables listed for it below. Check them at the start and fail with a clear message.
4. **Verdict:** the exit code. Zero is success; anything else is failure.
5. **Results:** on success the last task writes one JSON object, with mode 0600, to the path in `zill_result_file`, on the control side (`delegate_to: localhost`). Nothing is required on failure.
6. **Output:** standard output is shown to users as the live log. Keep it readable, use the default output format, and name tasks so a user understands them.
7. **Secrets:** any task that handles a secret sets `no_log: true`.
8. **Layout:** everything a playbook creates on a server follows [server-layout.md](server-layout.md).

## Common variables

Present in every run.

| Variable | Meaning |
|---|---|
| `zill_result_file` | Absolute path on the control side where the playbook writes its result |

## Playbooks

### `server_bootstrap`

Turns a fresh Ubuntu 24.04 or 26.04 server into a Zillsh-managed server: base packages, the `zill` group, the `/opt/zill` tree, `uv`, Postgres and Nginx, and what every supported Odoo version needs: build packages, wkhtmltopdf, certbot, Python in `/opt/zill/python` and the `zill-odoo@.service` template; and Mailpit, the server's mail catcher.
It also installs rclone, which copies backups between the server and S3-compatible storage.

Variables: none beyond the common ones.

Its first task on the server checks, without sudo, that the login user is root or has sudo without a password ("Check the login user can act as root"). If neither, the run fails before anything runs as root, with `The user <user> needs sudo without a password, or log in as root.` A run that passes the check returns the same result as before.

It also checks that Postgres's cluster `main` answers on the unix socket of port 5432 ("Check Postgres's cluster main answers on port 5432"). If it doesn't, the run fails with `Postgres's cluster main (<version>) on port 5432 doesn't start.`, followed by the last 20 lines of the cluster's log ([server-layout.md](server-layout.md#postgress-cluster-is-checked)).

Result:

| Field | Example |
|---|---|
| `ubuntu_version` | `"24.04"`, or `"26.04"` |
| `postgres_version` | `"16"` on 24.04, `"18"` on 26.04: the Postgres Ubuntu ships |
| `nginx_version` | `"1.24.0"` |
| `uv_version` | `"0.13.5"` |
| `python_versions` | `["3.10.22", "3.12.16"]`: every Python installed for Odoo, full versions, sorted |
| `wkhtmltopdf_version` | `"0.12.6.1"` |
| `mailpit_version` | `"1.34.1"` |
| `rclone_version` | `"1.76.0"` |

### `instance_deploy`

Creates or updates an Odoo instance on a bootstrapped server: the instance's Linux user, its attached repositories, venv, `odoo.conf`, database, unit and Nginx site, following [server-layout.md](server-layout.md). The first deploy of an Odoo version on a server also clones that version's shared source. Running it again for the same instance updates it: one run is one **update**.

Variables. Every one is required unless the table says otherwise; variables of the old contract are refused (below).

| Variable | Example | Meaning |
|---|---|---|
| `zill_instance_id` | `k3x9m2pa` | 8 lowercase letters and digits; every name derives from it |
| `zill_odoo_version` | `17.0` | One of the supported versions: `16.0`, `17.0`, `18.0`, `19.0` |
| `zill_http_port`, `zill_gevent_port` | `8100`, `8101` | Two different numbers from 1024 to 65535, chosen by the api, unique per server |
| `zill_repositories` | see below | The attached repositories, in order. A list, which may be empty |
| `zill_hostname` | `acme.zill.test` | The instance's host name, lowercase |
| `zill_tls` | `none` or `letsencrypt` | |
| `zill_tls_email` | `ops@acme.test` | Required for `letsencrypt`; may be `""` otherwise |
| `zill_database` | `create`, `keep` or `copy` | What happens to the database; see below |
| `zill_copy_from` | `p7r2c4zt` | With `copy`: the instance to copy, on the same server and the same Odoo version. Not needed otherwise |
| `zill_language` | `en_US` | With `create`: an Odoo language code (`fr_FR`, `es_419`, `sr@latin`). Not needed otherwise |
| `zill_country` | `BE` or `""` | With `create`: an ISO 3166 alpha-2 code, either case, or `""` to leave the company's country empty. Not needed otherwise |
| `zill_demo` | `false` | With `create`: `true` loads Odoo's demo data. Not needed otherwise |
| `zill_admin_password` | | With `create`: the password of the `admin` user, any text but empty. Secret: `no_log`, never in the result. Not needed otherwise |
| `zill_upgrade` | `none`, `all` or `["sale_custom"]` | Which modules the update upgrades; see below |
| `zill_mail_catcher` | `true` | `true` off production: Odoo sends its mail to the server's Mailpit, tagged `zill_<id>`. `false` for production: Odoo's own outgoing mail settings apply |
| `zill_odoo_conf` | `"workers = 2\n"` | The instance's own `odoo.conf` lines, as text, `""` for none; see [The instance's settings](#the-instances-settings) |
| `zill_requirements` | `"phonenumbers==8.13.40\n"` | The instance's own Python requirements, as text, `""` for none; see [The instance's settings](#the-instances-settings) |

**`zill_repositories`:** a list, which may be empty, of objects with these text fields, all required:

| Field | Example | Meaning |
|---|---|---|
| `id` | `r4n8q2xd` | 8 lowercase letters and digits, unique in the list. Names the checkout `repos/<id>/` and the key `.ssh/repo_<id>` |
| `url` | `git@github.com:acme/addons.git` | SSH (`user@host:path` or `ssh://user@host/path`) or HTTPS without a user name or password: the api's git URL rule |
| `branch` | `main` | The branch to fetch. For the Enterprise repository the api passes the Odoo version; the playbook does not check that |
| `commit` | `""` or a SHA | Empty: the branch's head. Otherwise 7 to 40 lowercase hex digits, a commit of that branch the fetch brings |
| `deploy_key` | private key or `""` | The OpenSSH private key text. Secret: `no_log`. Not stored or used for an HTTPS URL, nor when empty |
| `kind` | `addons` or `enterprise` | At most one `enterprise` |

The order of the list is the order of the Addons repositories in the addons path; the Enterprise repository comes after them wherever it is in the list.

**`zill_database`:**

- **`create`** stops the instance, drops its database and the files of the dropped one, creates the database and installs only `base`, with demo data when `zill_demo` (Odoo 16.0 to 18.0 load it unless told `--without-demo=all`; 19.0 only with `--with-demo`). Like Odoo's own database manager, it loads `zill_language` with `base` (`--load-language`, except for `en_US`, which is always there) and makes it the `admin` user's language, sets the main company's country from `zill_country` and its currency to that country's, and sets the `admin` user's password from `zill_admin_password`. A language Odoo cannot load or a country it does not know fails the deploy, naming the code.
- **`keep`** keeps the database and its data. A missing database fails the deploy before anything changes, with "Instance … has no database on this server to keep; deploy it with zill_database create": the api passes `create` only for an instance that never had a successful `create`, and `keep` on a missing database fails the update.
- **`copy`** drops the database, copies in `zill_copy_from`'s database (owned by this instance's role) and filestore (renamed for this database), runs Odoo's `neutralize` on it, and gives it its own database secret and UUID. With `zill_mail_catcher`, the copy's mail goes to Mailpit; its copied mail servers stay disabled. The source keeps running and is only read. A source that does not exist, or runs another Odoo version, fails the deploy before anything changes.
- **None of them installs the repositories' modules.** Users install modules from Odoo's Apps.

**`zill_upgrade`**, after the database step, while the instance is stopped: `none` upgrades nothing, so the update only restarts Odoo. `all` runs `-u all`. A list of module names (letters, digits and `_`, may be empty) runs `-u` on those that are installed (state `installed` or `to upgrade`); the others are skipped and reported in `skipped_upgrades`. Nothing is ever installed by an upgrade.

What it does, in order:

1. **Checks** every variable, then the `keep` database or the `copy` source, and fails before anything changes with a message that names each problem. Messages name variables, list positions, lines and keys, never a value. The old contract's `zill_repo_url`, `zill_repo_branch`, `zill_repo_commit`, `zill_deploy_key`, `zill_odoo_options` and `zill_python_packages` are refused by name, and `zill_database: fresh` as not one of the three modes, so an outdated caller fails at once instead of half-working.
2. **Fetches every repository before anything else changes,** as the instance user: a new one is cloned (`--no-checkout`, its branch only), a checked-out one fetches its branch. Each uses its own key only, written beside the stored one for the fetch; the git host's key is accepted on first contact. A repository that cannot be read fails the run here, with "Could not read repository <url>: <git's error>" for each, or "Repository <url> has no commit <commit>". The running instance is untouched: stored keys and checkouts stay as they were, and checkouts this run started are removed. Only a first deploy leaves the instance's new user and home, and a first deploy of a version the shared Odoo source.
3. **Checks out** each repository at its commit, discarding local changes to tracked files, with submodules; then stores each key at `.ssh/repo_<id>`, mode 0600. If a checkout fails (a submodule that cannot be fetched, say), every checkout goes back to its previous commit and the run fails with "Could not check out repository <url>: <git's error>".
4. **Modules:** in each repository, every folder that holds a `__manifest__.py`, except folders inside modules, hidden folders and symbolic links. The addons path is each Addons repository's folders that directly hold modules, in the list's order, then the Enterprise repository's, then Odoo's own addons. A module in more than one repository loads from the first in that order and is reported in `duplicates`.
5. **Python packages:** Odoo's `requirements.txt`, each repository's `requirements.txt` if it has one, and the requirement lines of `zill_requirements`, installed together by one pip command into the instance's venv as the instance user; a conflict between them fails the deploy. Odoo 16.0 and 17.0 also get `setuptools<82`: their gevent 21.8.0, which serves websockets when `workers` is above 0, imports `pkg_resources`, which setuptools 82 dropped. Packages taken off `zill_requirements` since the last run are uninstalled, as [The instance's settings](#the-instances-settings) says. Packages without a wheel are built on the server. For Odoo 16.0 and 17.0 those builds use Cython 3.0.0rc2, the only kind of Cython that builds their gevent 21.8.0, so a repository package that must be built with another Cython fails there.
6. **Configuration:** `odoo.conf` as [server-layout.md](server-layout.md) describes it, with `zill_odoo_conf`. The deploy does not roll back settings that stop Odoo from starting; `instance_configure` does.
7. **Repositories no longer listed:** their checkouts and keys are deleted, after `odoo.conf` stops naming them. Their modules stay installed in the database. So do the `repo/` and `.ssh/deploy_key` of the layout before M12.
8. **Database and upgrade,** with the instance stopped, as above.
9. **Start:** the unit is restarted, and the deploy waits until `/web/login` answers on the HTTP port (up to 3 minutes), and with `workers` above 0 until the gevent port listens. If it never does, the deploy fails with Odoo's last 40 log lines.
10. **TLS:** with `letsencrypt`, the first deploy asks Let's Encrypt for a certificate for `zill_hostname`, which must already resolve to the server with port 80 reachable. certbot renews it.

Result:

| Field | Example |
|---|---|
| `repositories` | One object per repository, in the order of `zill_repositories`, `[]` for none. Fields below |
| `duplicates` | `[{"module": "sale_custom", "repositories": ["r4n8q2xd", "m2k7c9wa"]}]`: each module found in more than one repository, sorted by name, with the repositories' ids in addons path order. The first one's copy is the one Odoo loads. `[]` for none |
| `database` | `"created"`, `"kept"` or `"copied"`: what the update did to the database |
| `skipped_upgrades` | `["sale_extra"]`: the modules of a `zill_upgrade` list that are not installed, so not upgraded, in the list's order. `[]` for `none` and `all` |
| `url` | `"http://acme.zill.test"`, or `https://` with `letsencrypt` |
| `odoo_conf_managed` | Zillsh's lines of `odoo.conf`, from `; Managed by Zillsh…` to the last line before the instance's own, joined by line feeds, without a final one, with the database manager password as `admin_passwd = ********`. When `zill_odoo_conf` sets `workers`, the `workers` line is left out, so these lines followed by `zill_odoo_conf` show each key once; the `odoo.conf` on the server still has the text's `workers` line in Zillsh's place. Otherwise it holds `workers = 0`. Never holds a secret of the instance's own lines |

Each object of `repositories`:

| Field | Example |
|---|---|
| `id` | `"r4n8q2xd"` |
| `commit` | `"c523b2815122a0d4a111e7fd033b1a567903192c"`: the full SHA checked out |
| `commit_message` | `"Add the sample module"`: its first line |
| `modules` | `["zill_sample"]`: the modules found in the repository, sorted |
| `requirements` | `"tabulate==0.9.0"`: the repository's `requirements.txt` as text, its first 64 KB, without its final line break. `""` when it has none. Read as the instance user, so the text is the repository's to choose: show it as text, never as markup |

A wrong deploy key fails at "Check every repository could be read", naming the repository's URL, before anything changes; the key never appears in the output. Neither does `zill_admin_password`.

### `instance_configure`

Applies a deployed instance's settings without an update: its Python requirements, its `odoo.conf` and its Nginx site, then restarts it. It never touches the repositories, the database or the certificate.

Variables:

| Variable | Meaning |
|---|---|
| `zill_instance_id`, `zill_odoo_version`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls`, `zill_mail_catcher` | As for `instance_deploy`, with the instance's current values |
| `zill_odoo_conf`, `zill_requirements` | Required, as for `instance_deploy`. See [The instance's settings](#the-instances-settings) |

What it does:

1. Fails before anything changes with "Instance … was never deployed on this server" when the instance has no `instance.env`, or "Instance … does not run Odoo …" when its version is not `zill_odoo_version`. `zill_odoo_options` and `zill_python_packages`, the old contract's, are refused by name.
2. Installs and uninstalls the Python packages as a deploy does, with the `requirements.txt` of every repository checked out in `repos/`. If pip fails, the run stops there: `odoo.conf` stays and Odoo keeps running.
3. Rewrites `odoo.conf`, with the addons path the last deploy wrote and the database manager password kept, and the Nginx site. An `odoo.conf` without an addons path fails here, asking for a deploy. The site uses HTTPS only when `zill_tls` is `letsencrypt` and the certificate exists; the next deploy gets a missing one.
4. Restarts the unit and waits as a deploy does (up to 3 minutes; a crash loop takes all of them), then reloads Nginx if the site changed.
5. **If Odoo does not answer,** puts the previous `odoo.conf` and Nginx site back, restarts it again and fails with "Odoo did not answer on port … with the new settings. The previous settings were restored and Odoo answers again", then Odoo's last 40 log lines from the failed start. Packages it installed stay installed. If Odoo does not answer with the previous settings either, it fails with "… and not with the previous settings either, which were restored", then the same log lines.

It always restarts Odoo, even when nothing changed. Running it twice ends in the same state.

Result:

| Field | Example |
|---|---|
| `odoo_conf_managed` | As for `instance_deploy`: Zillsh's lines of the `odoo.conf` it wrote, the database manager password masked, without the `workers` line when `zill_odoo_conf` sets `workers` |

### The instance's settings

`instance_deploy` and `instance_configure` take the same two texts, check them before anything changes, and fail with a message that names each problem (the first 10, then how many more). A message names the variable, the line number and the key, never a value, and never repeats a requirement line: either text may hold a credential. The api checks them first. The rules are in `roles/odoo_instance/filter_plugins/odoo_instance.py`, `odoo_conf_problems` and `requirements_problems`.

Both texts are split into lines at line feeds; a final line feed ends the last line. A line holding a control character (U+0000 to U+001F, U+007F to U+009F, tab excepted) or a lone surrogate is refused, whatever the line is: Python reads a carriage return as a line break, so a comment could hide an option.

**`zill_odoo_conf`:** the instance's own lines of `odoo.conf`, at most 64 KB in UTF-8. Each line is one of:

- **Blank:** only spaces and tabs.
- **A comment:** `;` or `#` first, after optional spaces and tabs.
- **An option:** `key = value`, the key at the start of the line (Odoo reads an indented line as more of the option above), spaces and tabs allowed around `=`. There are no section headers: Zillsh writes `[options]`.
  - Keys match `^[a-z][a-z0-9_]*$` and appear once.
  - Refused keys, those Zillsh manages: `db_name`, `dbfilter`, `db_host`, `db_port`, `db_user`, `db_password`, `db_sslmode`, `addons_path`, `data_dir`, `http_port`, `http_interface`, `http_enable`, `gevent_port`, `longpolling_port`, `xmlrpc_port`, `xmlrpc_interface`, `proxy_mode`, `list_db`, `admin_passwd`, `logfile`, `syslog`, `pidfile`, and every `smtp_*` key while `zill_mail_catcher` is true.
  - Values, without the spaces and tabs around them, are at most 1024 characters, with no control characters (tabs included), `{` or `}`.

How it is written: `odoo.conf` holds Zillsh's lines, then `; From the instance's configuration in Zillsh.`, then the text as given, comments and blank lines included. A `workers` line replaces Zillsh's `workers = 0` in place, with its value, and is left out below: Odoo refuses a key set twice. The reported `odoo_conf_managed` then leaves Zillsh's `workers` line out instead, so a dashboard shows the text's line once, where the person wrote it. When nothing but blank lines would follow, the comment and the text are left out. Above 0 `workers`, Odoo runs prefork and Nginx sends `/websocket` to `zill_gevent_port`; otherwise to the HTTP port. Odoo does not check unknown keys: a module can read them with `config.get(…)`. A value Odoo cannot use (`workers = abc`) stops it from starting.

**`zill_requirements`:** the instance's own Python requirements. Each line is blank, a comment (`#` first, after optional spaces and tabs), or a requirement line, at most 100 of them: a name, optional extras, optional version specifiers, an optional environment marker after `;`. For example `phonenumbers==8.13.40`, `requests[socks]`, `num2words>=0.5,<0.6 ; python_version >= "3.8"`.

- Refused in a requirement line: pip options (anything starting with `-`), direct references (`name @ url`), URLs, paths, a bare archive file name (`name.whl`, `name.zip`, `name.tar.gz` and the like, which pip takes for a file), a comment after the package, `\`, `$` and old-style `name (>=1.0)`. Spaces may separate the parts; a line may not start with one. The pattern is `REQUIREMENT_LINE` in the filter plugin.
- pip gets the requirement lines, without the spaces around them, as arguments.
- **Recorded** as the text, with a final line feed, in the instance's `extra-requirements.txt` after pip succeeds.
- **Removed packages are uninstalled:** names in the previous `extra-requirements.txt` but not in the new text, compared as PEP 503 normalises them (case-insensitive; `-`, `_` and `.` alike). A name Odoo's or a repository's `requirements.txt` lists, or `setuptools` on 16.0 and 17.0, stays installed. The packages a removed one pulled in stay installed. After uninstalling, pip installs everything again, so a removed package that another still needs comes back.

### `instance_remove`

Removes an instance without a trace, as "Removing an instance" in [server-layout.md](server-layout.md) lists. Removing an instance that does not exist succeeds.

Variables:

| Variable | Example | Meaning |
|---|---|---|
| `zill_instance_id` | `k3x9m2pa` | The instance to remove |
| `zill_hostname` | `main-addons.zill.test` | Its host name, to delete its certificate if it has one |

Result: `{}`.

### `instance_backup`

Copies an instance's database and filestore from its server straight to the team's S3-compatible storage, as "Backups" in [server-layout.md](server-layout.md) describes. The instance keeps running.

Variables, the same for `instance_restore`:

| Variable | Example | Meaning |
|---|---|---|
| `zill_instance_id` | `k3x9m2pa` | The instance to back up |
| `zill_backup_key` | `zill/<team id>/addons/k3x9m2pa/20261208T020000Z` | The backup's object prefix: letters, digits, `.`, `_` and `-` in parts separated by `/`, no `/` at either end, no part `.` or `..` |
| `zill_s3_endpoint` | `https://s3.eu-central-1.amazonaws.com` | `http` or `https` URL with no path |
| `zill_s3_region` | `eu-central-1` | Letters, digits, `.`, `_` and `-` |
| `zill_s3_bucket` | `acme-backups` | A bucket name |
| `zill_s3_access_key` | | No spaces |
| `zill_s3_secret_key` | | No spaces. Secret: `no_log` |

What it does with them:

- **`<key>/database.dump`:** the instance's database, by `pg_dump --format=custom` as the instance's role.
- **`<key>/filestore.tar.gz`:** a gzip tar of the instance's filestore (`data/filestore/zill_<id>/`), its entries relative to that folder (`./3f/3f2a…`). An empty archive when the instance has no filestore yet.
- **Streaming:** both go from `pg_dump` and `tar` straight to the storage; the server's disk never holds a copy. Each object may be up to about 312 GiB.
- **The storage** is addressed path-style (`<endpoint>/<bucket>/<key>/…`), as the api does. The bucket is never created, and objects already at the key are overwritten.

Result:

| Field | Example |
|---|---|
| `database_bytes` | `2463918`: the size of `database.dump` in the storage |
| `filestore_bytes` | `5120731`: the size of `filestore.tar.gz` in the storage |
| `odoo_version` | `"17.0"`: the instance's Odoo version. `instance_restore` accepts the backup only into an instance of the same version |

Wrong credentials, a wrong endpoint or an unreachable storage fail at "Report a storage that cannot be reached", with the storage's error, before anything is dumped. The secret key never appears in the output. A backup that fails later may leave incomplete objects at its key; the engine deletes them.

### `instance_restore`

Replaces an instance's database and filestore with a backup's, and starts it again. The instance may be another than the one backed up, if it runs the same Odoo version. Its configuration, repositories and venv stay. Its modules are not upgraded: after restoring a backup taken at other commits, deploy with `keep` and `zill_upgrade: all` to upgrade them.

Variables: those of `instance_backup`. `zill_instance_id` is the instance to restore into.

What it does:

1. Checks both of the backup's objects are in the storage. If the storage cannot be read ("Report a storage that cannot be read") or an object is missing ("Check the backup is complete"), it fails here, before it changes anything.
   - Then checks the server's Postgres can restore the backup: the same Postgres version as the backup's or a newer one, read from the header of `database.dump`. A backup from a newer Postgres, such as one taken on Ubuntu 26.04 (Postgres 18) restored onto 24.04 (Postgres 16), fails here too ("Check this server's Postgres can restore the backup"), with a message naming both versions.
2. Unpacks the backup beside the instance's own database and filestore while the instance keeps running: `pg_restore` as the instance's role, `tar` as its user. The server needs free disk for a second copy of both.
3. Checks the restored database is of the instance's Odoo version ("Check the backup is of Odoo …").
4. Stops the instance, swaps in the backup's database (both renames in one transaction) and filestore, and starts the instance. It waits until `/web/login` answers (up to 3 minutes), or fails with Odoo's last 40 log lines.
5. Removes the replaced database and filestore.

Any failure before step 4 leaves the instance running on its own data, and removes what the restore unpacked.

Result: `{}`.
