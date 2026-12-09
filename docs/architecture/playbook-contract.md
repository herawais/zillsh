# Playbook contract

> **Status: proposal.** Build to it as written (open decision 3 in [open.md](../decisions/open.md)). The owner may change it.

The handshake between the **engine** (which calls playbooks) and the **ansible** area (which writes them).

**Written by the ansible area, read by the engine.** If the engine needs a new playbook, variable or result field, that is a task for the ansible area. The engine never calls anything that is not described here.

## How the engine runs a playbook

For every job the engine creates a **run directory** with mode 0700 in the system's temporary folder, and deletes it when the job ends, whether it succeeded, failed or timed out.

| File | Mode | Content |
|---|---|---|
| `inventory.yml` | 0600 | One host in the group `target` |
| `id_key` | 0600 | The server's SSH private key, decrypted for this run only |
| `known_hosts` | 0600 | The host key recorded when the server was added |
| `vars.json` | 0600 | Every variable for the playbook |
| `result.json` | 0600 | Written by the playbook on success. Its path is passed as `zill_result_file` |

The engine runs this command with the **Ansible project folder as its working directory**, so that `ansible.cfg` is loaded. In the repo that folder is `infra/ansible/`; the engine gets its path from `ZILL_ANSIBLE_DIR`.

```sh
ansible-playbook -i <run>/inventory.yml -e @<run>/vars.json playbooks/<name>.yml
```

The engine kills a run that exceeds its timeout (`ZILL_PLAYBOOK_TIMEOUT`, default 60 minutes: a first deploy on a busy server can spend 30 building Python packages) and records it as failed.

The inventory sets `ansible_host`, `ansible_port`, `ansible_user`, `ansible_ssh_private_key_file`, and SSH arguments that point at the run's `known_hosts` with strict host key checking.

No variable is ever passed on the command line, because command lines are visible to other processes.

**Free text is tagged `!unsafe`.** Ansible renders `{{ }}` and `{% %}` found in any variable it reads from `vars.json`, lookups included, and lookups run in the control plane: a value of `{{ lookup('pipe', 'id') }}` runs `id` there. A playbook cannot guard against it, since reading the variable renders it. So the engine tags every variable that holds text a person typed, at least `zill_odoo_options` and `zill_python_packages`. Ansible reads `vars.json` as YAML, of which JSON is a subset, so the tag goes before the value and the rest stays JSON:

```json
{"zill_instance_id": "k3x9m2pa", "zill_odoo_options": !unsafe {"workers": "2"}, "zill_python_packages": !unsafe ["phonenumbers==8.13.40"]}
```

A tagged object or list is never rendered, nor anything inside it.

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

Turns a fresh Ubuntu LTS server into a Zillsh-managed server: base packages, the `zill` group, the `/opt/zill` tree, `uv`, Postgres and Nginx, and what every supported Odoo version needs: build packages, wkhtmltopdf, certbot, Python in `/opt/zill/python` and the `zill-odoo@.service` template; and Mailpit, the server's mail catcher.
It also installs rclone, which copies backups between the server and S3-compatible storage.

Variables: none beyond the common ones.

Result:

| Field | Example |
|---|---|
| `ubuntu_version` | `"24.04"` |
| `postgres_version` | `"16"` |
| `nginx_version` | `"1.24.0"` |
| `uv_version` | `"0.13.5"` |
| `python_versions` | `["3.10.22", "3.12.16"]`: every Python installed for Odoo, full versions, sorted |
| `wkhtmltopdf_version` | `"0.12.6.1"` |
| `mailpit_version` | `"1.34.1"` |
| `rclone_version` | `"1.76.0"` |

### `instance_deploy`

Deploys a commit of a project's branch as a native Odoo instance on a bootstrapped server: the instance's Linux user, repository, venv, `odoo.conf`, database, unit and Nginx site, following [server-layout.md](server-layout.md). The first deploy of an Odoo version on a server also clones that version's shared source. Running it again for the same instance redeploys it.

Variables:

| Variable | Example | Meaning |
|---|---|---|
| `zill_instance_id` | `k3x9m2pa` | 8 lowercase letters and digits; every name derives from it |
| `zill_odoo_version` | `17.0` | One of the supported versions: `16.0`, `17.0`, `18.0`, `19.0` |
| `zill_http_port`, `zill_gevent_port` | `8100`, `8101` | Two different numbers from 1024 to 65535, chosen by the api, unique per server |
| `zill_repo_url` | `git@github.com:acme/addons.git` | SSH (`user@host:path` or `ssh://`) or HTTPS |
| `zill_repo_branch` | `main` | |
| `zill_repo_commit` | `""` or a SHA | Empty: the branch's current head. Otherwise 7 to 40 lowercase hex digits |
| `zill_deploy_key` | private key or `""` | The OpenSSH private key text. Empty for a public HTTPS repository. Secret: `no_log` |
| `zill_hostname` | `main-addons.zill.test` | The instance's host name, lowercase |
| `zill_tls` | `none` or `letsencrypt` | |
| `zill_tls_email` | `ops@acme.test` | Required for `letsencrypt`; may be `""` otherwise |
| `zill_database` | `fresh`, `keep` or `copy` | `fresh`: drop and create the database, then install. `keep`: update. `copy`: a neutralized copy of another instance's database and files, then update |
| `zill_copy_from` | `p7r2c4zt` | With `copy`: the instance to copy, on the same server and the same Odoo version. Not needed otherwise |
| `zill_demo` | `true` | Demo data when the database is created |
| `zill_mail_catcher` | `true` | `true` for development and staging: Odoo sends its mail to the server's Mailpit, tagged `zill_<id>`. `false` for production: Odoo's own outgoing mail settings apply |
| `zill_odoo_options` | `{"workers": "2"}` | Optional, `{}` when missing. The instance's extra `odoo.conf` options; see [The instance's settings](#the-instances-settings). Tagged `!unsafe` |
| `zill_python_packages` | `["phonenumbers==8.13.40"]` | Optional, `[]` when missing. The instance's extra Python packages; see [The instance's settings](#the-instances-settings). Tagged `!unsafe` |

What it does with them:

- **Repository:** cloned, or fetched, as the instance user, then checked out at `zill_repo_commit` or the branch head, discarding local changes, with submodules. With a deploy key, it is stored in the instance's home and used for SSH; the git host's key is accepted on first contact. An empty key removes a stored one.
- **Python packages:** Odoo's `requirements.txt`, the repository's `requirements.txt` if it has one, and `zill_python_packages`, installed together by one pip command into the instance's venv as the instance user; a conflict between them fails the deploy. Odoo 16.0 and 17.0 also get `setuptools<82`: their gevent 21.8.0, which serves websockets when `workers` is above 0, imports `pkg_resources`, which setuptools 82 dropped. Packages taken off `zill_python_packages` since the last run are uninstalled, as [The instance's settings](#the-instances-settings) says. Packages without a wheel are built on the server. For Odoo 16.0 and 17.0 those builds use Cython 3.0.0rc2, the only kind of Cython that builds their gevent 21.8.0, so a repository package that must be built with another Cython fails there.
- **Modules:** every folder of the repository that holds a `__manifest__.py`, except folders inside modules, hidden folders and symbolic links.
- **Database:** `fresh`, or `keep` when the database does not exist yet, creates it and installs `base` and the repository's modules, with demo data if `zill_demo`. `keep` on an existing database installs modules new to the repository and updates the others; its data stays. `copy` drops the database, copies in `zill_copy_from`'s database (owned by this instance's role) and filestore (renamed for this database), runs Odoo's `neutralize` on it, gives it its own database secret and UUID, then installs new modules and updates the others like `keep`. With `zill_mail_catcher`, the copy's mail goes to Mailpit; its copied mail servers stay disabled. The source keeps running and is only read. A source that does not exist, or runs another Odoo version, fails the deploy before anything changes. Either way the deploy fails if a module is not installed afterwards.
- **Configuration:** `odoo.conf` as [server-layout.md](server-layout.md) describes it, with `zill_odoo_options`. The deploy does not roll back options that stop Odoo from starting; `instance_configure` does.
- **Start:** the unit is restarted, and the deploy waits until `/web/login` answers on the HTTP port (up to 3 minutes), and with `workers` above 0 until the gevent port listens. If it never does, the deploy fails with Odoo's last 40 log lines.
- **TLS:** with `letsencrypt`, the first deploy asks Let's Encrypt for a certificate for `zill_hostname`, which must already resolve to the server with port 80 reachable. certbot renews it.

Result:

| Field | Example |
|---|---|
| `commit` | `"c523b2815122a0d4a111e7fd033b1a567903192c"`: the full SHA deployed |
| `commit_message` | `"Add the sample module"`: its first line |
| `url` | `"http://main-addons.zill.test"`, or `https://` with `letsencrypt` |
| `modules` | `["zill_sample"]`: the repository's modules, sorted |
| `database` | `"fresh"`, `"kept"` or `"copied"`: what the deploy did to the database. `keep` on a missing database reports `"fresh"` |
| `requirements` | `"tabulate==0.9.0"`: the repository's `requirements.txt` as text, its first 64 KB, without its final line break. `""` when it has none. Read as the instance user, so the text is the repository's to choose: show it as text, never as markup |

A deploy with a wrong deploy key fails at "Get the project's repository"; the key never appears in the output.

### `instance_configure`

Applies a deployed instance's settings without a deploy: its extra Python packages, its `odoo.conf` and its Nginx site, then restarts it. It never touches the repository, the database or the certificate.

Variables:

| Variable | Meaning |
|---|---|
| `zill_instance_id`, `zill_odoo_version`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls`, `zill_mail_catcher` | As for `instance_deploy`, with the instance's current values |
| `zill_odoo_options`, `zill_python_packages` | Required. See [The instance's settings](#the-instances-settings). Tagged `!unsafe` |

What it does:

1. Fails before anything changes with "Instance … was never deployed on this server" when the instance has no `instance.env`, or "Instance … does not run Odoo …" when its version is not `zill_odoo_version`.
2. Installs and uninstalls the Python packages as a deploy does. If pip fails, the run stops there: `odoo.conf` stays and Odoo keeps running.
3. Rewrites `odoo.conf`, with the addons path of the current checkout and the database manager password kept, and the Nginx site. The site uses HTTPS only when `zill_tls` is `letsencrypt` and the certificate exists; the next deploy gets a missing one.
4. Restarts the unit and waits as a deploy does (up to 3 minutes; a crash loop takes all of them), then reloads Nginx if the site changed.
5. **If Odoo does not answer,** puts the previous `odoo.conf` and Nginx site back, restarts it again and fails with "Odoo did not answer on port … with the new settings. The previous settings were restored and Odoo answers again", then Odoo's last 40 log lines from the failed start. Packages it installed stay installed. If Odoo does not answer with the previous settings either, it fails with "… and not with the previous settings either, which were restored", then the same log lines.

It always restarts Odoo, even when nothing changed. Running it twice ends in the same state.

Result: `{}`.

### The instance's settings

`instance_deploy` and `instance_configure` take the same two variables, check them before anything changes, and fail with a message that names the problem. The message names options, never their values, and never repeats package lines: either may hold a credential. The api checks them first.

**`zill_odoo_options`:** an object of option name to string value, written to `odoo.conf` after Zillsh's own lines, sorted by name.

- Names match `^[a-z][a-z0-9_]*$`. Values are strings of at most 1024 characters with no control characters (U+0000 to U+001F, U+007F to U+009F), so no line breaks.
- Refused names, those Zillsh manages: `db_name`, `dbfilter`, `db_host`, `db_port`, `db_user`, `db_password`, `db_sslmode`, `addons_path`, `data_dir`, `http_port`, `http_interface`, `http_enable`, `gevent_port`, `longpolling_port`, `xmlrpc_port`, `xmlrpc_interface`, `proxy_mode`, `list_db`, `admin_passwd`, `logfile`, `syslog`, `pidfile`, and every `smtp_*` name while `zill_mail_catcher` is true.
- `workers` replaces Zillsh's `workers = 0`. Above 0, Odoo runs prefork and Nginx sends `/websocket` to `zill_gevent_port`; otherwise to the HTTP port.
- Odoo does not check unknown names: a module can read them with `config.get(…)`. A value Odoo cannot use (`workers = abc`) stops it from starting.

**`zill_python_packages`:** a list of at most 50 requirement lines, as in a requirements file: a name, optional extras, optional version specifiers, an optional environment marker after `;`. For example `phonenumbers==8.13.40`, `requests[socks]`, `num2words>=0.5,<0.6 ; python_version >= "3.8"`.

- Refused: pip options (anything starting with `-`), direct references (`name @ url`), URLs, paths, a bare archive file name (`name.whl`, `name.zip`, `name.tar.gz` and the like, which pip takes for a file), comments, `\`, `$`, line breaks and old-style `name (>=1.0)`. Spaces may separate the parts; a line may not start with one. The playbook's pattern is `odoo_instance_package_line` in `roles/odoo_instance/defaults/main.yml`.
- **Recorded** in the instance's `extra-requirements.txt` after pip succeeds.
- **Removed packages are uninstalled:** names in the previous `extra-requirements.txt` but not in the new list, compared as PEP 503 normalises them (case-insensitive; `-`, `_` and `.` alike). A name Odoo's or the repository's `requirements.txt` lists, or `setuptools` on 16.0 and 17.0, stays installed. The packages a removed one pulled in stay installed. After uninstalling, pip installs everything again, so a removed package that another still needs comes back.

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

Replaces an instance's database and filestore with a backup's, and starts it again. The instance may be another than the one backed up, if it runs the same Odoo version. Its configuration, repository and venv stay. Its modules are not updated: after restoring a backup taken at another commit, deploy with `keep` to update them.

Variables: those of `instance_backup`. `zill_instance_id` is the instance to restore into.

What it does:

1. Checks both of the backup's objects are in the storage. If the storage cannot be read ("Report a storage that cannot be read") or an object is missing ("Check the backup is complete"), it fails here, before it changes anything.
2. Unpacks the backup beside the instance's own database and filestore while the instance keeps running: `pg_restore` as the instance's role, `tar` as its user. The server needs free disk for a second copy of both.
3. Checks the restored database is of the instance's Odoo version ("Check the backup is of Odoo …").
4. Stops the instance, swaps in the backup's database (both renames in one transaction) and filestore, and starts the instance. It waits until `/web/login` answers (up to 3 minutes), or fails with Odoo's last 40 log lines.
5. Removes the replaced database and filestore.

Any failure before step 4 leaves the instance running on its own data, and removes what the restore unpacked.

Result: `{}`.
