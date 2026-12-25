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

### Mirrors

Optional, and unset in production: the engine passes each in every run only when it has its setting. Without them, the playbooks fetch from GitHub. Development sets both, pointing at the mirror service of `compose.dev.yml`; an operator may point them at mirrors of their own.

| Variable | Example | Meaning |
|---|---|---|
| `zill_odoo_repo` | `git://mirror/odoo.git` | From `ZILL_ODOO_SOURCE_URL`. Where `instance_deploy` clones a version's shared Odoo source in place of `https://github.com/odoo/odoo.git`: a repository with Odoo's branches (`17.0`, …). An `https`, `http` or `git` URL without a user name, password, query or fragment; anything else fails the deploy's checks. The clone's task says "Clone Odoo from GitHub, once per server (takes a few minutes), through <URL>" |
| `zill_release_mirror` | `http://mirror/github` | From `ZILL_RELEASE_MIRROR`. A base URL that replaces `https://github.com` in the release files `server_bootstrap` downloads, the same path after it: uv, wkhtmltopdf, Mailpit and rclone. An `http` or `https` URL without a user name, password, query, fragment or final slash; anything else fails "Check the release mirror, if the engine named one". The checksums stay the same: wkhtmltopdf's, Mailpit's and rclone's are pinned in their roles, and uv's is its release's `.sha256` file, fetched from the same place as the file |

A mirror that can't serve a file fails the run at that download, as GitHub would; a file whose checksum doesn't match fails it too.

## Playbooks

### `server_bootstrap`

Turns a fresh Ubuntu 24.04 or 26.04 server into a Zillsh-managed server: base packages, the `zill` group, the `/opt/zill` tree, `uv`, Postgres and Nginx, and what every supported Odoo version needs: build packages, wkhtmltopdf, certbot with its Nginx and Cloudflare DNS plugins, Python in `/opt/zill/python` and the `zill-odoo@.service` template; and Mailpit, the server's mail catcher.
It also installs rclone, which copies backups between the server and a backup storage, S3-compatible or SFTP, and puts Zillsh's own Odoo modules in `/opt/zill/addons`: `zillsh_login`, for [login links](#login-links).
Nginx gets two files of Zillsh's own: the default HTTPS site `zill-default.conf`, which refuses the handshake for a name no site claims, and `conf.d/zill-server-names.conf`, whose server-name hash sizes hold up to 20 domains per instance of up to 253 characters ([server-layout.md](server-layout.md#nginxs-own-files)).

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
| `zill_database` | `create`, `keep`, `copy` or `restore` | What happens to the database; see below |
| `zill_copy_from` | `p7r2c4zt` | With `copy`: the instance to copy, on the same server and the same Odoo version. Not needed otherwise |
| `zill_backup_key`, `zill_storage_kind` and the storage's variables | | With `restore`: the backup to restore and the storage that holds it, as for [`instance_backup`](#instance_backup), S3 or SFTP. Secrets: `no_log`. Not needed otherwise |
| `zill_backup_filestore` | `true` | Optional, `true` without it. With `restore`: `false` says the backup holds the database only, as [`instance_restore`](#instance_restore) takes it |
| `zill_language` | `en_US` | With `create`: an Odoo language code (`fr_FR`, `es_419`, `sr@latin`). Not needed otherwise |
| `zill_country` | `BE` or `""` | With `create`: an ISO 3166 alpha-2 code, either case, or `""` to leave the company's country empty. Not needed otherwise |
| `zill_demo` | `false` | With `create`: `true` loads Odoo's demo data. Not needed otherwise |
| `zill_admin_password` | | With `create`: the password of the `admin` user, any text but empty. Secret: `no_log`, never in the result. Not needed otherwise |
| `zill_upgrade` | `none`, `all` or `["sale_custom"]` | Which modules the update upgrades; see below |
| `zill_mail_catcher` | `true` | `true` off production: Odoo sends its mail to the server's Mailpit, tagged `zill_<id>`. `false` for production: Odoo's own outgoing mail settings apply |
| `zill_odoo_conf` | `"workers = 2\n"` | The instance's own `odoo.conf` lines, as text, `""` for none; see [The instance's settings](#the-instances-settings) |
| `zill_requirements` | `"phonenumbers==8.13.40\n"` | The instance's own Python requirements, as text, `""` for none; see [The instance's settings](#the-instances-settings) |
| `zill_domains` | `[{"name": "acme.zill.test", "redirect": false}]` | Optional: the instance's domains, `zill_hostname` among them, each with its challenge. Without it, `zill_hostname` alone. See [Domains](#domains) |
| `zill_renew` | `["www.acme.test"]` | Optional: domains whose certificate to renew now. See [Domains](#domains) |
| `zill_cloudflare_token` | | Optional: a Cloudflare API token that can edit the DNS of the zones of the domains whose `challenge` is `cloudflare`. Needed only for those, with `letsencrypt`. Secret: `no_log`, on the server only while certbot uses it, never in the result. See [Through Cloudflare's DNS](#through-cloudflares-dns) |
| `zill_login_public_key` | `A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=` | Optional: the public key of Zillsh's login links, base64 of its raw 32 bytes (Ed25519), 44 characters. Given, `odoo.conf` gets the login lines and Odoo takes [login links](#login-links); absent or `null`, `odoo.conf` and the site are as without login links. Not a secret. Anything else fails the checks |

**`zill_repositories`:** a list, which may be empty, of objects with these fields, text and required unless the table says otherwise:

| Field | Example | Meaning |
|---|---|---|
| `id` | `r4n8q2xd` | 8 lowercase letters and digits, unique in the list. Names the checkout `repos/<id>/` and the key `.ssh/repo_<id>` |
| `url` | `git@github.com:acme/addons.git` | SSH (`user@host:path` or `ssh://user@host/path`) or HTTPS without a user name or password: the api's git URL rule |
| `branch` | `main` | The branch to fetch. For the Enterprise repository the api passes the Odoo version; the playbook does not check that |
| `commit` | `""` or a SHA | Empty: the branch's head. Otherwise 7 to 40 lowercase hex digits, a commit of that branch the fetch brings |
| `deploy_key` | private key or `""` | The OpenSSH private key text. Secret: `no_log`. Not stored or used for an HTTPS URL, nor when empty |
| `kind` | `addons` or `enterprise` | At most one `enterprise` |
| `submodule_keys` | `[{"url": "git@github.com:acme/shared.git", "deploy_key": "…"}]` | Optional list, which may be empty: the keys of its private submodules, below. `url` is an SSH URL by the rule of the repository's, `deploy_key` an OpenSSH private key text. Secret: `no_log` |

**Private submodules** ([decision 0018](../decisions/0018-submodule-keys.md)): while a repository's submodules are fetched, git asks for each by its address. When one of the repository's `submodule_keys` is for exactly that repository, ssh gets that key alone; otherwise the repository's own `deploy_key`, as without `submodule_keys`. Addresses are the same when the user, the host (whatever its case), the port (22 when absent) and the path are, the path without a leading slash, a trailing slash or a final `.git`. So `git@github.com:acme/shared` and `ssh://git@github.com/acme/shared.git` are the same, `acme/shared-extra` is another. It holds for submodules in submodules, and for relative URLs (`../shared.git`), which git resolves first. A key counts for its own repository's checkout only, never for another of the list. The keys are on the server only during step 3, below.

The order of the list is the order of the Addons repositories in the addons path; the Enterprise repository comes after them wherever it is in the list.

**`zill_database`:**

- **`create`** stops the instance, drops its database and the files of the dropped one, creates the database and installs only `base`, with demo data when `zill_demo` (Odoo 16.0 to 18.0 load it unless told `--without-demo=all`; 19.0 only with `--with-demo`). Like Odoo's own database manager, it loads `zill_language` with `base` (`--load-language`, except for `en_US`, which is always there) and makes it the `admin` user's language, sets the main company's country from `zill_country` and its currency to that country's, and sets the `admin` user's password from `zill_admin_password`. A language Odoo cannot load or a country it does not know fails the deploy, naming the code.
- **`keep`** keeps the database and its data. A missing database fails the deploy before anything changes, with "Instance … has no database on this server to keep; deploy it with zill_database create": the api passes `create` only for an instance that never had a successful `create`, and `keep` on a missing database fails the update.
- **`copy`** drops the database, copies in `zill_copy_from`'s database (owned by this instance's role) and filestore (renamed for this database), runs Odoo's `neutralize` on it, and gives it its own database secret and UUID. With `zill_mail_catcher`, the copy's mail goes to Mailpit; its copied mail servers stay disabled. The source keeps running and is only read. A source that does not exist, or runs another Odoo version, fails the deploy before anything changes.
- **`restore`** makes a backup the instance's database and filestore, for a new instance from a backup ([decision 0015](../decisions/0015-backups-like-odoo.md)). Everything else is as for `create`; no language, country, demo data or admin password: the backup's users and passwords stay.
  - **Before anything changes,** the storage, the backup's files and this server's Postgres are checked as `instance_restore` checks them, with its messages ("Report a storage that cannot be read", "Check the backup is complete", "Check this server's Postgres can restore the backup"). A full backup missing `filestore.tar.gz` fails as incomplete.
  - **At the database step,** the backup is unpacked beside the instance's database and filestore, as `instance_restore` does (`zill_<id>_restore`, [server-layout.md](server-layout.md#backups)), and must be of `zill_odoo_version` ("Check the backup is of Odoo …"). With `zill_mail_catcher` (not production) it is neutralized as `copy` neutralizes: Odoo's `neutralize`, its mail to Mailpit, its own database secret and UUID. Without it (production) it stays as backed up. Only then does it replace whatever database and filestore the instance had.
  - **A database-only backup** (`zill_backup_filestore: false`): the instance starts with an empty filestore, and Odoo's asset bundles are cleared (their `ir_attachment` rows, `res_model` `ir.ui.view` with a `/web/assets/` URL) so Odoo builds its CSS and JavaScript again. Other attachments are missing.
  - **A failure** drops what was unpacked: the instance has its previous database, or none, never a half-made one. The storage credentials are removed at the end, success or failure.
  - The engine passes `zill_upgrade: none`: modules are not upgraded, the backup's code being deployed at the backup's commits.
- **None of them installs the repositories' modules.** Users install modules from Odoo's Apps.

**`zill_upgrade`**, after the database step, while the instance is stopped: `none` upgrades nothing, so the update only restarts Odoo. `all` runs `-u all`. A list of module names (letters, digits and `_`, may be empty) runs `-u` on those that are installed (state `installed` or `to upgrade`); the others are skipped and reported in `skipped_upgrades`. Nothing is ever installed by an upgrade.

What it does, in order:

1. **Checks** every variable, then the `keep` database, the `copy` source or the `restore` backup, and fails before anything changes with a message that names each problem. Messages name variables, list positions, lines and keys, never a value. The old contract's `zill_repo_url`, `zill_repo_branch`, `zill_repo_commit`, `zill_deploy_key`, `zill_odoo_options` and `zill_python_packages` are refused by name, and `zill_database: fresh` as not one of the four modes, so an outdated caller fails at once instead of half-working.
2. **Fetches every repository before anything else changes,** as the instance user: a new one is cloned (`--no-checkout`, its branch only), a checked-out one fetches its branch. Submodules wait for step 3. Each uses its own key only, written beside the stored one for the fetch; the git host's key is accepted on first contact. A repository that cannot be read fails the run here, with "Could not read repository <url>: <git's error>" for each, or "Repository <url> has no commit <commit>". The running instance is untouched: stored keys and checkouts stay as they were, and checkouts this run started are removed. Only a first deploy leaves the instance's new user and home, and a first deploy of a version the shared Odoo source.
3. **Checks out** each repository at its commit, discarding local changes to tracked files, with submodules, each at the commit its parent pins; each key is stored at `.ssh/repo_<id>`, mode 0600. If a checkout fails (a submodule that cannot be fetched, say), every checkout goes back to its previous commit, with the same keys, and the run fails with "Could not check out repository <url>: <git's error>", which names the submodule's URL. The `submodule_keys` are in `.ssh/submodules/`, mode 0600, for this step only: they are removed whether it succeeds or fails, and a run first removes what a killed one left.
4. **Modules:** in each repository, every folder that holds a `__manifest__.py`, except folders inside modules, hidden folders and symbolic links. The addons path is each Addons repository's folders that directly hold modules, in the list's order, then the Enterprise repository's, then Odoo's own addons. A module in more than one repository loads from the first in that order and is reported in `duplicates`.
5. **Python packages:** Odoo's `requirements.txt`, each repository's `requirements.txt` if it has one, and the requirement lines of `zill_requirements`, installed together by one pip command into the instance's venv as the instance user; a conflict between them fails the deploy. Odoo 16.0 and 17.0 also get `setuptools<82`: their gevent 21.8.0, which serves websockets when `workers` is above 0, imports `pkg_resources`, which setuptools 82 dropped. Packages taken off `zill_requirements` since the last run are uninstalled, as [The instance's settings](#the-instances-settings) says. Packages without a wheel are built on the server. For Odoo 16.0 and 17.0 those builds use Cython 3.0.0rc2, the only kind of Cython that builds their gevent 21.8.0, so a repository package that must be built with another Cython fails there.
6. **Configuration:** `odoo.conf` as [server-layout.md](server-layout.md) describes it, with `zill_odoo_conf`, and the [login lines](#login-links) with `zill_login_public_key`. Zillsh's own Odoo modules are put in `/opt/zill/addons` first, so a server bootstrapped before them has them. The deploy does not roll back settings that stop Odoo from starting; `instance_configure` does.
7. **Repositories no longer listed:** their checkouts and keys are deleted, after `odoo.conf` stops naming them. Their modules stay installed in the database. So do the `repo/` and `.ssh/deploy_key` of the layout before M12.
8. **Database and upgrade,** with the instance stopped, as above.
9. **Start:** the unit is restarted, and the deploy waits until `/web/login` answers on the HTTP port (up to 3 minutes), and with `workers` above 0 until the gevent port listens. If it never does, the deploy fails with Odoo's last 40 log lines.
10. **Domains,** as a domains run applies them ([Domains](#domains)): with `letsencrypt`, a certificate for each domain that has none, and a renewal for each in `zill_renew`, over HTTP or through Cloudflare's DNS by each domain's `challenge`; the Nginx site; the certificates of domains the instance no longer has, deleted. A certificate that fails never fails the deploy: its domain is served over HTTP, and `domains` reports the error.

Result:

| Field | Example |
|---|---|
| `repositories` | One object per repository, in the order of `zill_repositories`, `[]` for none. Fields below |
| `duplicates` | `[{"module": "sale_custom", "repositories": ["r4n8q2xd", "m2k7c9wa"]}]`: each module found in more than one repository, sorted by name, with the repositories' ids in addons path order. The first one's copy is the one Odoo loads. `[]` for none |
| `database` | `"created"`, `"kept"`, `"copied"` or `"restored"`: what the update did to the database |
| `skipped_upgrades` | `["sale_extra"]`: the modules of a `zill_upgrade` list that are not installed, so not upgraded, in the list's order. `[]` for `none` and `all` |
| `url` | `"http://acme.zill.test"`, or `https://` once the main domain, `zill_hostname`, has its certificate |
| `odoo_conf_managed` | Zillsh's lines of `odoo.conf`, from `; Managed by Zillsh…` to the last line before the instance's own, joined by line feeds, without a final one, with the database manager password as `admin_passwd = ********`. When `zill_odoo_conf` sets `workers`, the `workers` line is left out, so these lines followed by `zill_odoo_conf` show each key once; the `odoo.conf` on the server still has the text's `workers` line in Zillsh's place. Otherwise it holds `workers = 0`. With the [login lines](#login-links), the same goes for `server_wide_modules`. Never holds a secret of the instance's own lines |
| `login_ready` | `true` when this run wrote the [login lines](#login-links) (`zill_login_public_key` was given) and Odoo answered with them: from now on the instance takes login links. `false` otherwise |
| `domains` | Each domain's certificate, in the order of `zill_domains`. See [Domains](#domains) |

Each object of `repositories`:

| Field | Example |
|---|---|
| `id` | `"r4n8q2xd"` |
| `commit` | `"c523b2815122a0d4a111e7fd033b1a567903192c"`: the full SHA checked out |
| `commit_message` | `"Add the sample module"`: its first line |
| `modules` | `["zill_sample"]`: the modules found in the repository, sorted |
| `requirements` | `"tabulate==0.9.0"`: the repository's `requirements.txt` as text, its first 64 KB, without its final line break. `""` when it has none. Read as the instance user, so the text is the repository's to choose: show it as text, never as markup |

A submodule key never appears in the output or the result. A wrong deploy key fails at "Check every repository could be read", naming the repository's URL, before anything changes; the key never appears in the output. Neither does `zill_admin_password`, nor `zill_cloudflare_token`, nor a storage's secret.

### `instance_configure`

Applies a deployed instance's settings without an update: its Python requirements, its `odoo.conf` and its Nginx site, then restarts it. It never touches the repositories, the database or the certificates.

Variables:

| Variable | Meaning |
|---|---|
| `zill_instance_id`, `zill_odoo_version`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls`, `zill_mail_catcher` | As for `instance_deploy`, with the instance's current values |
| `zill_odoo_conf`, `zill_requirements` | Required, as for `instance_deploy`. See [The instance's settings](#the-instances-settings) |
| `zill_domains` | Optional, as for `instance_deploy`: the site serves these domains. Pass the instance's current list, or the site loses the others. Each domain's `challenge` is checked, then unused. See [Domains](#domains) |
| `zill_login_public_key` | Optional, as for `instance_deploy`: given, `odoo.conf` gets the [login lines](#login-links); absent, it loses them. A restart is this playbook with the settings as applied, so the engine passes it here too |

What it does:

1. Fails before anything changes with "Instance … was never deployed on this server" when the instance has no `instance.env`, or "Instance … does not run Odoo …" when its version is not `zill_odoo_version`. `zill_odoo_options` and `zill_python_packages`, the old contract's, are refused by name.
2. Installs and uninstalls the Python packages as a deploy does, with the `requirements.txt` of every repository checked out in `repos/`. If pip fails, the run stops there: `odoo.conf` stays and Odoo keeps running.
3. Puts Zillsh's own Odoo modules in `/opt/zill/addons`, as the bootstrap does, so a server bootstrapped before them has them before `odoo.conf` names them. Rewrites `odoo.conf`, with the addons path the last deploy wrote (read back without `/opt/zill/addons`, which the login lines put back first) and the database manager password kept, and the Nginx site. An `odoo.conf` without an addons path fails here, asking for a deploy. The site serves `zill_domains`, each over HTTPS only when `zill_tls` is `letsencrypt` and the domain has its certificate. It never asks for, renews or deletes a certificate: a domains run or the next deploy gets the missing ones.
4. Restarts the unit and waits as a deploy does (up to 3 minutes; a crash loop takes all of them), then reloads Nginx if the site changed.
5. **If Odoo does not answer,** puts the previous `odoo.conf` and Nginx site back, restarts it again and fails with "Odoo did not answer on port … with the new settings. The previous settings were restored and Odoo answers again", then Odoo's last 40 log lines from the failed start. Packages it installed stay installed. If Odoo does not answer with the previous settings either, it fails with "… and not with the previous settings either, which were restored", then the same log lines.

It always restarts Odoo, even when nothing changed. Running it twice ends in the same state.

Result:

| Field | Example |
|---|---|
| `odoo_conf_managed` | As for `instance_deploy`: Zillsh's lines of the `odoo.conf` it wrote, the database manager password masked, without the `workers` line when `zill_odoo_conf` sets `workers`, nor the `server_wide_modules` line when it sets that |
| `login_ready` | As for `instance_deploy`: `true` when this run wrote the [login lines](#login-links) and Odoo answered with them |
| `domains` | As for `instance_deploy`, but never `failed`: a domain without a certificate reports `none`, since `instance_configure` asks for none. See [Domains](#domains) |

### `instance_domains`

Applies a deployed instance's domains in seconds, without restarting Odoo: each domain's certificate, the Nginx site, and the certificates of removed domains, as [Domains](#domains) says. For a change to the instance's domains, and to renew a certificate.

Variables:

| Variable | Meaning |
|---|---|
| `zill_instance_id`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls`, `zill_tls_email` | As for `instance_deploy`, with the instance's current values |
| `zill_domains` | Optional, as for `instance_deploy`. Without it, `zill_hostname` alone |
| `zill_renew` | Optional: the domains whose certificate to renew now |
| `zill_cloudflare_token` | Optional, as for `instance_deploy`: needed only when a domain's `challenge` is `cloudflare` |

What it does:

1. Checks every variable, then fails before anything changes with "Instance … was never deployed on this server; deploy it first." when the instance has no `instance.env`.
2. Reads the `workers` line of the instance's `odoo.conf`, so the site sends `/websocket` where the running Odoo serves it, and whether it has the [login lines](#login-links), so the site keeps their tokens out of its access log.
3. Reads whether the instance is stopped: its unit is disabled, as [`instance_stop`](#instance_stop) leaves it (`systemctl is-enabled` says `disabled`).
4. Applies the domains: the certificates, the site, checked with `nginx -t` and loaded when it or a certificate changed, then the removed domains' certificates. **A stopped instance stays stopped:** its site answers every domain with Zillsh's page, as `instance_stop` writes it, and certificates are asked for, renewed and deleted as for a running one.

It never starts, stops or restarts Odoo, and never touches `odoo.conf`, the packages, the repositories or the database. Running it again changes nothing (`changed=0`), even with a domain whose certificate keeps failing, which each run tries again.

Result:

| Field | Example |
|---|---|
| `domains` | Each domain's certificate, in the order of `zill_domains`. See [Domains](#domains) |

### `instance_stop`

Stops a deployed instance's Odoo and keeps it stopped through a reboot. Its site answers every domain with Zillsh's page, status 503, until [`instance_start`](#instance_start). Nothing else changes: `odoo.conf`, the packages, the repositories, the database, the filestore and the certificates stay.

Variables, those of `instance_domains` without the certificate ones:

| Variable | Meaning |
|---|---|
| `zill_instance_id`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls` | As for `instance_deploy`, with the instance's current values |
| `zill_domains` | Optional, as for `instance_deploy`: the site answers these domains. Pass the instance's current list, or the site loses the others |

`zill_tls_email`, `zill_renew` and `zill_cloudflare_token` aren't needed: neither playbook asks for, renews or deletes a certificate, nor writes `domains.txt`. Passed anyway, they change nothing; `zill_renew` and `zill_cloudflare_token` are still checked, and so is each domain's `challenge`.

What it does:

1. Checks every variable, then fails before anything changes with "Instance … was never deployed on this server; deploy it first." when the instance has no `instance.env`.
2. Stops the unit `zill-odoo@<id>` and disables it, so a reboot doesn't start it. A disabled unit is how every playbook tells a stopped instance.
3. Writes Zillsh's page, `/opt/zill/www/zillsh-stopped.html`, and the site: for each domain, every request gets the page with status 503, whatever its method or path, except:
   - `/.well-known/zillsh-check`, on port 80, which still answers the instance's id;
   - certbot's challenge, which still gets through;
   - on port 80, a domain with a certificate, which still sends a 301 to `https://<domain>`. Its block on port 443 serves the certificate as before, and the page.

   A redirecting domain answers the page too, instead of its 301 to the main domain. The site is checked with `nginx -t` and loaded.

Running it again changes nothing (`changed=0`).

Result:

| Field | Example |
|---|---|
| `status` | `"stopped"` |

**While stopped,** [`instance_domains`](#instance_domains) keeps the page, and [`instance_backup`](#instance_backup), [`instance_restore`](#instance_restore) and [`instance_remove`](#instance_remove) work; a restore leaves the instance stopped. `instance_deploy` and `instance_configure` would start Odoo, since both restart it: the engine doesn't run them on a stopped instance.

### `instance_start`

Starts a stopped instance: its site serves Odoo again, then its unit is enabled and started, and the run waits until Odoo answers, as a deploy does. Starting a running instance doesn't restart it.

Variables: those of [`instance_stop`](#instance_stop).

What it does:

1. Checks every variable and that the instance was deployed, as `instance_stop` does.
2. Reads the `workers` and login lines of the instance's `odoo.conf`, for `/websocket` and login links, as `instance_domains` does.
3. Writes the site as a running instance's, with HTTPS for each domain that has a certificate, checks it with `nginx -t` and loads it.
4. Enables and starts the unit, and waits until `/web/login` answers on the HTTP port (up to 3 minutes), and with `workers` above 0 until the gevent port listens. If it never does, the run fails with "Odoo did not answer on port …. Its last log lines:" and Odoo's last 40 log lines. The unit stays enabled and the site serves Odoo, as after a deploy whose Odoo doesn't start: the instance is no longer stopped.

Running it again changes nothing (`changed=0`).

Result:

| Field | Example |
|---|---|
| `status` | `"running"` |

### The instance's settings

`instance_deploy` and `instance_configure` take the same two texts, check them before anything changes, and fail with a message that names each problem (the first 10, then how many more). A message names the variable, the line number and the key, never a value, and never repeats a requirement line: either text may hold a credential. The api checks them first. The rules are in `roles/odoo_instance/filter_plugins/odoo_instance.py`, `odoo_conf_problems` and `requirements_problems`.

Both texts are split into lines at line feeds; a final line feed ends the last line. A line holding a control character (U+0000 to U+001F, U+007F to U+009F, tab excepted) or a lone surrogate is refused, whatever the line is: Python reads a carriage return as a line break, so a comment could hide an option.

**`zill_odoo_conf`:** the instance's own lines of `odoo.conf`, at most 64 KB in UTF-8. Each line is one of:

- **Blank:** only spaces and tabs.
- **A comment:** `;` or `#` first, after optional spaces and tabs.
- **An option:** `key = value`, the key at the start of the line (Odoo reads an indented line as more of the option above), spaces and tabs allowed around `=`. There are no section headers: Zillsh writes `[options]`.
  - Keys match `^[a-z][a-z0-9_]*$` and appear once.
  - Refused keys, those Zillsh manages: `db_name`, `dbfilter`, `db_host`, `db_port`, `db_user`, `db_password`, `db_sslmode`, `addons_path`, `data_dir`, `http_port`, `http_interface`, `http_enable`, `gevent_port`, `longpolling_port`, `xmlrpc_port`, `xmlrpc_interface`, `proxy_mode`, `list_db`, `admin_passwd`, `logfile`, `syslog`, `pidfile`, `zillsh_login_public_key`, `zillsh_instance_id`, and every `smtp_*` key while `zill_mail_catcher` is true.
  - Values, without the spaces and tabs around them, are at most 1024 characters, with no control characters (tabs included), `{` or `}`.

How it is written: `odoo.conf` holds Zillsh's lines, then `; From the instance's configuration in Zillsh.`, then the text as given, comments and blank lines included. A `workers` line replaces Zillsh's `workers = 0` in place, with its value, and is left out below: Odoo refuses a key set twice. The reported `odoo_conf_managed` then leaves Zillsh's `workers` line out instead, so a dashboard shows the text's line once, where the person wrote it. With the [login lines](#login-links), a `server_wide_modules` line is merged into Zillsh's the same way, with `zillsh_login` added. When nothing but blank lines would follow, the comment and the text are left out. Above 0 `workers`, Odoo runs prefork and Nginx sends `/websocket` to `zill_gevent_port`; otherwise to the HTTP port. Odoo does not check unknown keys: a module can read them with `config.get(…)`. A value Odoo cannot use (`workers = abc`) stops it from starting.

**`zill_requirements`:** the instance's own Python requirements. Each line is blank, a comment (`#` first, after optional spaces and tabs), or a requirement line, at most 100 of them: a name, optional extras, optional version specifiers, an optional environment marker after `;`. For example `phonenumbers==8.13.40`, `requests[socks]`, `num2words>=0.5,<0.6 ; python_version >= "3.8"`.

- Refused in a requirement line: pip options (anything starting with `-`), direct references (`name @ url`), URLs, paths, a bare archive file name (`name.whl`, `name.zip`, `name.tar.gz` and the like, which pip takes for a file), a comment after the package, `\`, `$` and old-style `name (>=1.0)`. Spaces may separate the parts; a line may not start with one. The pattern is `REQUIREMENT_LINE` in the filter plugin.
- pip gets the requirement lines, without the spaces around them, as arguments.
- **Recorded** as the text, with a final line feed, in the instance's `extra-requirements.txt` after pip succeeds.
- **Removed packages are uninstalled:** names in the previous `extra-requirements.txt` but not in the new text, compared as PEP 503 normalises them (case-insensitive; `-`, `_` and `.` alike). A name Odoo's or a repository's `requirements.txt` lists, or `setuptools` on 16.0 and 17.0, stays installed. The packages a removed one pulled in stay installed. After uninstalling, pip installs everything again, so a removed package that another still needs comes back.

### Login links

Signed one-time links that log a person in to an instance's Odoo as one of its users ([decision 0012](../decisions/0012-owner-batch-2026-12-14.md), M22). Zillsh signs them with its own Ed25519 key; the server holds only the public key. The engine passes it as `zill_login_public_key` to `instance_deploy` and `instance_configure`, and stores their `login_ready`.

**The login lines,** in Zillsh's lines of `odoo.conf`, when `zill_login_public_key` is given:

```ini
addons_path = /opt/zill/addons,<the instance's addons path>
; Login links from Zillsh: zillsh_login checks them with Zillsh's public key.
server_wide_modules = base,web,zillsh_login
zillsh_login_public_key = <zill_login_public_key>
zillsh_instance_id = <zill_instance_id>
```

- **`addons_path`** holds Zillsh's own modules' folder once, first, so no repository can stand in for `zillsh_login`.
- **`server_wide_modules`** is the instance's own value, or Odoo's default for the version when it sets none (`base,web` on 16.0 to 18.0, `base,rpc,web` on 19.0), with `zillsh_login` added unless it is there, in one line: spaces around the commas are dropped. The text's own line is left out below, as `workers` is.
- **Without the variable,** none of these lines, and `odoo.conf` and the site are as without login links. A run without it takes them away.
- **`zillsh_login`** is loaded server-wide and never installed in a database: it has no models and no data, and its manifest says it isn't installable, so Odoo's Apps list shows it as not installable.

**The site** gets a `location = /zillsh/login` with `access_log off` in each server block, doing what `/` does there (Odoo, a 301, or while stopped Zillsh's page with 503), and where it proxies to Odoo `error_log /dev/null emerg`, so no token reaches Nginx's logs. `instance_domains`, `instance_stop` and `instance_start` keep it when the instance's `odoo.conf` has `zillsh_login_public_key`.

**The link:** `GET https://<main domain>/zillsh/login?token=<payload>.<signature>` (`http://` without a certificate). Both parts are base64url without padding:

- **`payload`:** a JSON object, as UTF-8: `i`, the instance's id; `d`, its database (`zill_<id>`; in the cluster, the one [its record names](cluster-layout.md#its-data)); `l`, the user's login; `e`, the expiry in Unix seconds, a whole number, 60 s after signing; `n`, the nonce, 16 to 64 of `A-Z a-z 0-9 _ -` (Zillsh sends 16 random bytes in base64url). Other keys are ignored.
- **`signature`:** Ed25519 over exactly the payload's bytes, 64 bytes.

The module checks, in order, answering 403 at the first that fails: the method is `GET`; `odoo.conf` has both keys; the token is at most 2048 characters, of two base64url parts; the signature, before anything is read from the payload; the payload is an object with those types; `i` is `zillsh_instance_id`; `d` is the database it serves; `n`'s form; `e` plus 30 s of clock skew is not past; `e` is at most 90 s ahead (60 plus the skew); then it records `n`, refusing one already used; then the user, by exact login, must exist, be active, and be neither public nor the system user (`__system__`, id 1). Portal users may log in.

- **Success:** the browser's previous session, if any, is logged out, and a session opens for the user as Odoo's own login opens one (`Session.finalize`), with a new session id. A user with two-factor authentication gets in: the signed link is the authorization. 303 to `/web`.
- **Refusal:** 403, `text/plain`, one sentence that never repeats the request; Odoo's log gets a warning saying why, without the token, its payload or the login.
- **Both** answers carry `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
- **Once:** used nonces are kept in `data/zillsh_login_nonces` in the instance's home ([server-layout.md](server-layout.md#per-instance)), under an exclusive lock across Odoo's workers, each until its link's expiry plus 30 s, then pruned. A file that can't be read or written refuses the link.
- **Odoo's log** shows the request line as `GET /zillsh/login?[hidden]`: the module filters werkzeug's logger.

### Domains

`instance_deploy`, `instance_configure` and `instance_domains` take the instance's domains, check them before anything changes, and fail with a message that names each problem (the first 10, then how many more), for example `zill_domains item 2 (www.acme.test): its name is the name of item 1`. The rules are in `roles/odoo_instance/filter_plugins/odoo_instance.py`, `domain_problems`, `renew_problems` and `cloudflare_token_problems`.

**`zill_domains`:** a list of at most 20 objects:

| Field | Example | Meaning |
|---|---|---|
| `name` | `"www.acme.test"` | A lowercase host name, by `zill_hostname`'s rule, so no wildcard. Once in the list |
| `redirect` | `false` | `false`: the domain serves Odoo. `true`: it sends a 301 to the main domain, with the same path |
| `challenge` | `"http"` | Optional. How Let's Encrypt checks the domain: `http`, the default, over HTTP; `cloudflare`, through its zone's DNS at Cloudflare, with `zill_cloudflare_token`. See [Through Cloudflare's DNS](#through-cloudflares-dns) |

The list holds `zill_hostname`, the main domain, with `redirect: false`. Its order is the order of the result. Without `zill_domains`, the list is `zill_hostname` alone, serving: what a caller from before domains gets.

**`zill_renew`** (`instance_deploy` and `instance_domains`): a list, which may be empty, of names in `zill_domains`. Each gets its first certificate's command again, by its `challenge` today, with `--force-renewal`, and a domain without a certificate its first one. certbot rewrites the certificate's renewal settings from that command, so a certificate moves to the domain's current challenge: an `http` renewal of one first issued through Cloudflare's DNS puts it back on the Nginx plugin and certbot's timer. Let's Encrypt allows about 5 certificates for the same name a week; its refusal becomes the domain's `error`. Ignored without `letsencrypt`.

**The site,** `zill-<id>.conf`, holds for each domain ([server-layout.md](server-layout.md#the-instances-site)):

- **On port 80:** `/.well-known/zillsh-check` answers the instance's id, `text/plain`, without a line feed, before any redirect. certbot's challenge gets through. Then, with a certificate, a 301 to `https://<domain>` with the same path; without one, Odoo, or for a redirecting domain a 301 to the main domain.
- **On port 443,** only with a certificate: Odoo, or a 301 to the main domain.
- **The main domain as a redirect target** is `https://<main domain>` when it has a certificate, `http://<main domain>` otherwise.
- **While the instance is stopped,** Zillsh's page with status 503 takes the place of Odoo and of the 301 to the main domain, on both ports. See [`instance_stop`](#instance_stop).

**Certificates,** with `zill_tls` `letsencrypt`: one per domain, certbot's, named after it.

- **A domain without one** gets one with the command a deploy has always used, `certbot certonly --nginx --non-interactive --agree-tos --email=<zill_tls_email> --cert-name=<domain> --domains=<domain> --deploy-hook='systemctl reload nginx'`. The site serves the domain over HTTP first, for the challenge. Every run tries again for each domain that has none. A `cloudflare` domain gets one through Cloudflare's DNS instead, below.
- **A certbot failure never fails the run.** The domain stays on HTTP, and its result is `failed` with certbot's error.
- **certbot renews** every `http` domain's certificate on its own timer. A `cloudflare` domain's is renewed only by `zill_renew`, until an `http` renewal puts it back on the timer.
- **Without `letsencrypt`,** nothing is asked for or renewed, the site serves every domain over HTTP, and each reports `none`. Certificates already there stay, unused.

**Removed domains:** `instance_deploy` and `instance_domains` record the instance's domains in its home, `domains.txt`. A name there that `zill_domains` no longer lists is a removed domain: once the site is loaded without it, its certificate is deleted (`certbot delete`), with or without `letsencrypt`. A domain that another site in `/etc/nginx/sites-available` names keeps its certificate: it has moved to that instance, or the site is the server's own, such as Zillsh's dashboard. A deletion that fails doesn't fail the run: the name stays in `domains.txt`, and the next run tries again.

**The result's `domains`:** one object per domain, in the order of `zill_domains`:

| Field | Example | Meaning |
|---|---|---|
| `name` | `"www.acme.test"` | |
| `certificate` | `"issued"`, `"failed"` or `"none"` | `issued`: the domain has a certificate and is served over HTTPS. `failed`: this run asked for one and certbot failed. `none`: no certificate, and none asked for: always without `letsencrypt`, and from `instance_configure` |
| `expires_at` | `"2027-03-12T10:00:00Z"` | The certificate's expiry, ISO 8601 in UTC, read with `openssl x509 -enddate`. `null` without a certificate |
| `error` | `"DNS problem: NXDOMAIN looking up A for shop.acme.test - check that a DNS record exists for this domain"` | certbot's first meaningful line when this run's certbot failed for the domain: the Certificate Authority's `Detail`, else why a renewal failed, else the first line that isn't certbot saying what it does. `null` otherwise. Also set beside `issued` when a renewal failed: the previous certificate stays |

#### Through Cloudflare's DNS

For a domain whose `challenge` is `cloudflare` ([decision 0012](../decisions/0012-owner-batch-2026-12-14.md), M21). Let's Encrypt checks a TXT record that certbot's `dns-cloudflare` plugin adds to the domain's zone through Cloudflare's API, so it works with Cloudflare's proxy on, and the site need not answer for the domain first.

- **The token** reaches the server only for the run's certbot commands, and only when a `cloudflare` domain needs a certificate or a renewal: a root-only file in memory, `/run/zill-cloudflare.<random>/cloudflare.ini` (0600, in a 0700 folder; [server-layout.md](server-layout.md)), holding `dns_cloudflare_api_token = <token>`. It is removed when those commands end, whatever happened, and is never in the log. `zill_cloudflare_token` must be printable characters without spaces, as Cloudflare's tokens are; `""` is the same as none.
- **The command,** per domain: `certbot certonly --dns-cloudflare --dns-cloudflare-credentials <file> --no-autorenew --non-interactive --agree-tos --email=<zill_tls_email> --cert-name=<domain> -d <domain>`, and `--force-renewal` when `zill_renew` names a domain that has a certificate. A certificate first issued over HTTP moves to Cloudflare's DNS at that renewal.
- **The certificate** is in certbot's usual place, `/etc/letsencrypt/live/<domain>/`, so the site is the same as for an `http` domain.
- **Renewals:** `--no-autorenew`, since certbot's timer would have no token. The engine renews each such certificate through `zill_renew` before it expires.
- **Without `zill_cloudflare_token`,** certbot isn't run for these domains, and the run doesn't fail: each reports `failed` (or `issued` with the error, for a renewal) with the error `No Cloudflare API token was given, and a certificate through Cloudflare's DNS needs one`.
- **A failure** is the domain's, as for `http`: certbot's error, for example `DNS problem: NXDOMAIN looking up TXT for _acme-challenge.shop.acme.test - check that a DNS record exists for this domain`, or certbot's own line when the token can't edit the zone.
- **The plugin** is Ubuntu's `python3-certbot-dns-cloudflare`, which `server_bootstrap` installs. A server bootstrapped before it gets it from the first run that needs it, before certbot: apt installs it if it is missing, refreshing its lists only when they are more than an hour old, and reports no change when it is there. If apt fails, the run goes on and certbot fails those domains with its own error.

### `instance_remove`

Removes an instance without a trace, as "Removing an instance" in [server-layout.md](server-layout.md) lists, except the database or the filestore when asked to keep them. Removing an instance that does not exist succeeds, and so does removing a stopped one.

Variables:

| Variable | Example | Meaning |
|---|---|---|
| `zill_instance_id` | `k3x9m2pa` | The instance to remove |
| `zill_hostname` | `main-addons.zill.test` | Its host name. Its certificate is deleted if it has one, and so is every certificate of a domain in the instance's `domains.txt`, except a domain another site names |
| `zill_keep_database` | `false` | Optional, `false` without it: `true` keeps the database, see below |
| `zill_keep_filestore` | `false` | Optional, `false` without it: `true` keeps the filestore, see below |

Without either, a removal does what it always did. What it keeps, it keeps under a name no instance can take, and nothing else of the instance stays:

- **`zill_keep_database`:** the database is renamed `zill_<id>_removed_<yyyymmdd>`, the removal's date in UTC, or `…-2`, `…-3` and so on when that name is taken. The database and everything in it are handed to `postgres`, `CONNECT` stays revoked from `PUBLIC`, and the instance's role is dropped as before, so no instance can connect to it. An instance without a database keeps none.
- **`zill_keep_filestore`:** the instance's `data/filestore/` (which holds `zill_<id>/`) moves to `/opt/zill/removed/<id>-<yyyymmdd>/filestore/`, or `<id>-<yyyymmdd>-2/` and so on when that folder is taken, before the home is deleted. Everything in it is handed to `root`, and both folders, like `/opt/zill/removed/`, are mode 0700. An instance without a filestore keeps none. When the filestore isn't a folder of the instance's own home, because a link leads elsewhere, the run fails before the user and home are deleted, with "… is not a folder of the instance's own home: a link leads elsewhere, so Zillsh does not move it."

The run's log names each kept part: "The database of instance … is kept as …, owned by postgres." and "The filestore of instance … is kept in …, owned by root."

Result:

| Field | Example |
|---|---|
| `kept_database` | `"zill_k3x9m2pa_removed_20261213"`: the name this run gave the database. `null` when it kept none |
| `kept_filestore` | `"/opt/zill/removed/k3x9m2pa-20261213/filestore"`: where this run moved the filestore. `null` when it kept none |

A removal that fails after keeping a part, and runs again, reports `null` for that part: it stays where the first run put it, which that run's log names.

### `instance_backup`

Copies an instance's database, and its filestore unless told not to, from its server straight to a backup storage, S3-compatible or SFTP, as "Backups" in [server-layout.md](server-layout.md) describes. The instance keeps running, or stays stopped.

Variables, the same for `instance_restore`:

| Variable | Example | Meaning |
|---|---|---|
| `zill_instance_id` | `k3x9m2pa` | The instance to back up |
| `zill_backup_key` | `zill/<team id>/addons/k3x9m2pa/20261208T020000Z` | The backup's object prefix: letters, digits, `.`, `_` and `-` in parts separated by `/`, no `/` at either end, no part `.` or `..` |
| `zill_backup_filestore` | `true` | Optional, `true` without it, so a caller from before works unchanged. `false`: a **database-only backup**, as Odoo's database manager makes without the filestore ([decision 0015](../decisions/0015-backups-like-odoo.md)): `database.dump` alone. Anything but `true` or `false` fails the checks |
| `zill_storage_kind` | `s3` or `sftp` | Optional, `s3` without it, so a caller from before SFTP works unchanged. Says which of the two sets of variables below names the storage; the other set isn't needed, and is ignored if passed |

**S3-compatible storage,** `zill_storage_kind` `s3`:

| Variable | Example | Meaning |
|---|---|---|
| `zill_s3_endpoint` | `https://s3.eu-central-1.amazonaws.com` | `http` or `https` URL with no path |
| `zill_s3_region` | `eu-central-1` | Letters, digits, `.`, `_` and `-` |
| `zill_s3_bucket` | `acme-backups` | A bucket name |
| `zill_s3_access_key` | | No spaces |
| `zill_s3_secret_key` | | No spaces. Secret: `no_log` |

**SFTP storage,** `zill_storage_kind` `sftp`: any SSH server, such as a Hetzner Storage Box, a NAS, or a [backup folder](#backup_folder) on a managed server.

| Variable | Example | Meaning |
|---|---|---|
| `zill_sftp_host` | `u123456.your-storagebox.de` | A host name or an IP address, by the engine's rule for a server's host: a letter, digit or `:` first, then letters, digits, `.`, `:` and `-`, at most 253 |
| `zill_sftp_port` | `23` | A number from 1 to 65535 |
| `zill_sftp_user` | `u123456` | Letters, digits, `.`, `_`, `@` and `-`, at most 64, not `-` first |
| `zill_sftp_path` | `/backups` | The folder backups go under, as the SFTP user sees it: absolute, or relative to the folder the user logs in to (`backups`), or `/`. Letters, digits, `.`, `_` and `-` in parts separated by `/`, no `/` at the end, no part `.` or `..`. For a backup folder, `backup_folder`'s result `path` |
| `zill_sftp_host_key` | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5…` | The SFTP server's host key, recorded when the storage was added: `<type> <key>`, as Zillsh records a server's, or one `known_hosts` line, `<host> <type> <key>`. An `ssh-ed25519`, `ecdsa-sha2-nistp256`, `-384`, `-521` or `ssh-rsa` key. See below |
| `zill_sftp_key` | | The storage's private key, OpenSSH or PEM, without a passphrase. Secret |
| `zill_sftp_password` | | The password: one line of at most 1024 characters, without control characters. Secret |

Exactly one of `zill_sftp_key` and `zill_sftp_password` is given: the other is left out or `""`.

- **The host key is checked on every connection.** The run writes a `known_hosts` line of its own for `zill_sftp_host` and `zill_sftp_port` (`<host>` on port 22, `[<host>]:<port>` on others, as ssh writes it), with the type and key of `zill_sftp_host_key`; the host part of a `known_hosts` line passed in isn't used. rclone checks the server's key against it (`known_hosts_file`), and offers only that type's algorithms, so a server with keys of several types shows the recorded one.
- **The secrets** go only into the run's root-only files ([server-layout.md](server-layout.md#backups)), written from templates: never in a task's arguments, a command line, the log or the result. The key is a file rclone reads (`key_file`). The password is written to a file that `rclone obscure -` reads on its standard input, and the obscured password goes straight into `rclone.conf`, which rclone needs. Both are removed when the run ends.
- **SFTP alone:** rclone runs no command on the SFTP server (`shell_type none`, no hash commands), so an SFTP-only user, chrooted or not, works.

What it does with them:

- **`<key>/database.dump`:** the instance's database, by `pg_dump --format=custom` as the instance's role.
- **`<key>/filestore.tar.gz`:** a gzip tar of the instance's filestore (`data/filestore/zill_<id>/`), its entries relative to that folder (`./3f/3f2a…`). An empty archive when the instance has no filestore yet. Not written for a database-only backup.
- **Streaming:** both go from `pg_dump` and `tar` straight to the storage; the server's disk never holds a copy. Each object may be up to about 312 GiB on S3.
- **S3:** the storage is addressed path-style (`<endpoint>/<bucket>/<key>/…`), as the api does. The bucket is never created, and objects already at the key are overwritten.
- **SFTP:** the two files are `<path>/<key>/database.dump` and `<path>/<key>/filestore.tar.gz`, the same names under the same key. The run first creates the folder `<path>/<key>`, with the folders above it, which also checks the host key, the login and that the path is writable before anything is dumped. Files already at the key are overwritten.

Result:

| Field | Example |
|---|---|
| `database_bytes` | `2463918`: the size of `database.dump` in the storage |
| `filestore_bytes` | `5120731`: the size of `filestore.tar.gz` in the storage. `null` for a database-only backup |
| `odoo_version` | `"17.0"`: the instance's Odoo version. `instance_restore` accepts the backup only into an instance of the same version |

The result is the same for both kinds of storage.

Wrong credentials, a wrong endpoint or an unreachable storage fail at "Report a storage that cannot be reached", before anything is dumped. For S3 the message is `Could not reach bucket <bucket> at <endpoint>: <the storage's error>`. For SFTP it is `Could not reach SFTP storage <user>@<host>:<port>: <why>`, the why in plain words:

| When | Why |
|---|---|
| The server's host key isn't the recorded one, or it has none of that type | `its host key doesn't match the one recorded for it, so nothing was sent to it` |
| The server refuses the key or the password | `the login failed: it refused <user> with this key` (or `with this password`) |
| The folder for the key can't be created | `<user> can't write to <path>` |
| Anything else: an unknown host, a refused connection, a timeout | rclone's own last line, such as `Failed to create file system for "zill:/backups/…": NewFs: couldn't connect SSH: dial tcp: lookup nas.acme.test: no such host` |

Neither secret ever appears in the output. A backup that fails later may leave incomplete objects at its key; the engine deletes them.

### `instance_restore`

Replaces an instance's database and filestore with a backup's, and starts it again, unless it is stopped. The instance may be another than the one backed up, if it runs the same Odoo version. Its configuration, repositories and venv stay. Its modules are not upgraded: after restoring a backup taken at other commits, deploy with `keep` and `zill_upgrade: all` to upgrade them.

Variables: those of `instance_backup`, S3 or SFTP. `zill_instance_id` is the instance to restore into. The backup is read from the storage that holds it. `zill_backup_filestore` says which kind of backup it is, as the engine recorded it, rather than the run guessing from what it finds: `false` for a database-only backup.

**A database-only backup** replaces the database alone: **the instance keeps its own filestore** ([decision 0015](../decisions/0015-backups-like-odoo.md), point 3), and the log says so ("Keep the instance's own filestore"). Odoo's asset bundles are cleared in the restored database, as a deploy from a database-only backup clears them, since the files they name may not be in the instance's filestore: Odoo builds its CSS and JavaScript again. Everything else is as for a full backup.

What it does:

1. Checks the backup's objects are in the storage: both, or `database.dump` alone for a database-only backup. A full backup without `filestore.tar.gz` is incomplete. If the storage cannot be read ("Report a storage that cannot be read") or an object is missing ("Check the backup is complete"), it fails here, before it changes anything.
   - **For SFTP,** the first says `Could not read SFTP storage <user>@<host>:<port>: <why>`, the why as for a backup, with `<user> can't read <path>` when the path can't be read. The second says `SFTP storage <user>@<host>:<port> has no database.dump or filestore.tar.gz under <path>/<key>.`, naming what is missing. For S3, both messages are as before.
   - Then checks the server's Postgres can restore the backup: the same Postgres version as the backup's or a newer one, read from the header of `database.dump`. A backup from a newer Postgres, such as one taken on Ubuntu 26.04 (Postgres 18) restored onto 24.04 (Postgres 16), fails here too ("Check this server's Postgres can restore the backup"), with a message naming both versions.
2. Unpacks the backup beside the instance's own database and filestore while the instance keeps running: `pg_restore` as the instance's role, `tar` as its user. The server needs free disk for a second copy of both.
3. Checks the restored database is of the instance's Odoo version ("Check the backup is of Odoo …").
4. Stops the instance, swaps in the backup's database (both renames in one transaction) and filestore, and starts the instance. It waits until `/web/login` answers (up to 3 minutes), or fails with Odoo's last 40 log lines. **A stopped instance** ([`instance_stop`](#instance_stop): its unit is disabled) **stays stopped:** the backup is swapped in, Odoo isn't started or waited for, and the log says "Instance … is stopped, so it stays stopped. Start it to run Odoo on the restored backup."
5. Removes the replaced database and filestore.

Any failure before step 4 leaves the instance running on its own data, and removes what the restore unpacked.

Result: `{}`.

### `backup_export`

Builds **Odoo's own backup zip** from a full backup, beside it in the same storage: `<key>/odoo.zip` ([decision 0015](../decisions/0015-backups-like-odoo.md), point 5). Odoo's database manager of the backup's version, and odoo.sh, restore it. It runs on any bootstrapped server that can reach the storage: it needs rclone, Postgres's `pg_restore` and Python, and no instance.

Variables: `zill_backup_key`, `zill_storage_kind` and the storage's variables, as for [`instance_backup`](#instance_backup), S3 or SFTP. Secrets are `no_log`, and removed from the server at the end, success or failure.

What it does:

1. Checks the backup as `instance_restore` does, before anything is written, with its messages: the storage can be read, the backup holds `database.dump` and `filestore.tar.gz` (a database-only backup has no zip: it fails here as incomplete), and this server's Postgres is as new as the backup's ("Check this server's Postgres can restore the backup"), since its `pg_restore` reads the dump.
2. **Builds the zip, streaming** (`roles/backup/files/odoo_zip.py`): `database.dump` and `filestore.tar.gz` come from the storage through `pg_restore` and the tar, and the zip goes back to the storage as it is written (`rclone rcat`). The server's disk holds none of them; its memory holds rclone's upload buffers (128 MiB for S3) and the rows of `ir_module_module`. The zip holds, in this order, as Odoo's `dump_db` writes them (16.0 to 19.0):
   - **`dump.sql`:** the database as plain SQL without owners, what Odoo's `pg_dump --no-owner` writes: `pg_restore --no-owner` from `database.dump`, run as `nobody` (it connects to no database).
   - **`manifest.json`:** the keys of Odoo's `dump_db_manifest`, indented by 4 as Odoo writes it: `odoo_dump` (`"1"`), `db_name` (the dumped database's name, from the dump's header: `zill_<id>`), `version` and `major_version` (`"17.0"`, from `base`'s version), `version_info` (`[17, 0, 0, "final", 0, ""]`, a stable release's), `pg_version` (`"16.0"`: Odoo's `"%d.%d"` of the server's version, which is `<major>.0` from Postgres 10 on, from the dump's header) and `modules` (each installed module's `latest_version`, read from `ir_module_module`'s rows as `dump.sql` streams by).
   - **`filestore/`:** the filestore's files, `filestore/3f/3f2a…`, plain files only.

   Deflated, with ZIP64, as Odoo's zip is. A zip already at `<key>/odoo.zip` is replaced.
3. **A failure** while building deletes the incomplete `odoo.zip` and fails "Report a zip that could not be built". Its message is a list of lines, at most the last 20: the failing tool's own, then `Could not build odoo.zip: <why>`, for example `["pg_restore: error: input file does not appear to be a valid archive (too short?)", "Could not build odoo.zip: pg_restore could not read database.dump"]`. A run killed outright may leave part of a zip there: the engine offers a zip only after a run that succeeded, and deletes `odoo.zip` with its backup.

Running it again builds the zip again: the same result.

Result:

| Field | Example |
|---|---|
| `zip_bytes` | `7603381`: the size of `odoo.zip` in the storage |

### `backup_folder`

Sets up a folder on a managed server as an SFTP storage that instances on any server back up to ([decision 0011](../decisions/0011-backup-storages.md), point 2), or takes it down. It runs on the server that holds the folder, which needs no bootstrap for it. What it creates is in [server-layout.md](server-layout.md#a-backup-folder).

Variables:

| Variable | Example | Meaning |
|---|---|---|
| `zill_state` | `present` or `absent` | Set the folder up, or take it down |
| `zill_backup_folder` | `/srv/zillsh-backups` | The folder: an absolute path, not `/`, with letters, digits, `.`, `_` and `-` in parts, no `/` at the end, no part `.` or `..`. Required for both states |
| `zill_sftp_public_key` | `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5… zillsh` | With `present`: the storage's public key, `<type> <key>` with an optional comment, of the types `zill_sftp_host_key` takes. Its private half is the `zill_sftp_key` backups use. Not needed with `absent` |
| `zill_delete_backups` | `false` | Optional, `false` without it. With `absent`: `true` deletes the backups in the folder too |

**`present`:**

1. **Checks** the folder and every folder above it that exists: each must be a folder owned by root and writable by root alone, as sshd requires of the folder it locks a user into. Otherwise the run fails before anything changes, with `<the folders that aren't> must be a folder owned by root and writable by root alone: sshd locks the SFTP user into <folder> only when it and every folder above it are. Choose another folder.` Zillsh never takes a folder from another owner.
2. **The user:** the system user `zillsh-backup`, in its own group, with no shell (`/usr/sbin/nologin`) and no password.
3. **The folder:** creates it, and any missing folder above it, root's, mode 0755, and in it `backups/`, the user's, mode 0700. Backups already in `backups/`, which a removal handed to root, become the user's again.
4. **The drop-in:** writes `/etc/ssh/sshd_config.d/zillsh-backup.conf`, checks `sshd -t`, then reloads `ssh`. Both only when the drop-in changed. If `sshd -t` fails, the drop-in goes back to what it was (or is removed when there was none), sshd isn't reloaded, so it keeps running as it was, and the run fails with `sshd refuses its settings with the SFTP user's drop-in, so the drop-in was taken back and sshd keeps running as it was: <sshd's error>`.
5. **The key:** `zill_sftp_public_key` becomes the only line of the user's `authorized_keys`, after `restrict`. Another key replaces it.

Result:

| Field | Example |
|---|---|
| `path` | `"/backups"`: the folder backups go under, as the SFTP user sees it |

**Backing up to it,** the engine passes `zill_storage_kind: sftp` with the server's own address as `zill_sftp_host`, its SSH port as `zill_sftp_port`, `zill_sftp_user: zillsh-backup`, the result's `path` as `zill_sftp_path`, the host key Zillsh recorded for the server as `zill_sftp_host_key`, and the private key as `zill_sftp_key`. A password never logs in as `zillsh-backup`.

**`absent`:**

1. Deletes the user's home and key, so it can't log in again, ends its sessions, and deletes the user and its group.
2. Removes the drop-in, checks `sshd -t`, then reloads `ssh`. If `sshd -t` fails, sshd isn't reloaded and the run fails with `sshd refuses the server's settings, so it was not reloaded and keeps running as it was: <sshd's error>`.
3. **The backups:** with `zill_delete_backups`, `backups/` is deleted, with everything in it. Without it, `backups/` stays, handed to root with everything in it, so no user who later gets the same user number owns them, and the log says `The backups in <folder>/backups stay on this server, owned by root.` The folder itself always stays: it may have been there before.

Result: `{}`.

**Either state, run again, changes nothing** (`changed=0`).

**One folder per server:** there is one `zillsh-backup` user per server. `present` with another folder moves the user, and new backups, there. The first folder's backups stay where they were, out of the user's reach until a `present` names that folder again.
