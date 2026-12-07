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

The engine kills a run that exceeds its timeout (`ZILL_PLAYBOOK_TIMEOUT`, default 30 minutes) and records it as failed.

The inventory sets `ansible_host`, `ansible_port`, `ansible_user`, `ansible_ssh_private_key_file`, and SSH arguments that point at the run's `known_hosts` with strict host key checking.

No variable is ever passed on the command line, because command lines are visible to other processes.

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

Turns a fresh Ubuntu LTS server into a Zill-managed server: base packages, the `zill` group, the `/opt/zill` tree, `uv`, Postgres and Nginx, and what every supported Odoo version needs: build packages, wkhtmltopdf, certbot, Python in `/opt/zill/python` and the `zill-odoo@.service` template; and Mailpit, the server's mail catcher.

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

What it does with them:

- **Repository:** cloned, or fetched, as the instance user, then checked out at `zill_repo_commit` or the branch head, discarding local changes, with submodules. With a deploy key, it is stored in the instance's home and used for SSH; the git host's key is accepted on first contact. An empty key removes a stored one.
- **Python packages:** Odoo's `requirements.txt`, plus the repository's `requirements.txt` if it has one, installed together by pip into the instance's venv as the instance user; a conflict between the two fails the deploy. Packages without a wheel are built on the server. For Odoo 16.0 and 17.0 those builds use Cython 3.0.0rc2, the only kind of Cython that builds their gevent 21.8.0, so a repository package that must be built with another Cython fails there.
- **Modules:** every folder of the repository that holds a `__manifest__.py`, except folders inside modules, hidden folders and symbolic links.
- **Database:** `fresh`, or `keep` when the database does not exist yet, creates it and installs `base` and the repository's modules, with demo data if `zill_demo`. `keep` on an existing database installs modules new to the repository and updates the others; its data stays. `copy` drops the database, copies in `zill_copy_from`'s database (owned by this instance's role) and filestore (renamed for this database), runs Odoo's `neutralize` on it, gives it its own database secret and UUID, then installs new modules and updates the others like `keep`. With `zill_mail_catcher`, the copy's mail goes to Mailpit; its copied mail servers stay disabled. The source keeps running and is only read. A source that does not exist, or runs another Odoo version, fails the deploy before anything changes. Either way the deploy fails if a module is not installed afterwards.
- **Start:** the unit is restarted, and the deploy waits until `/web/login` answers on the HTTP port (up to 3 minutes). If it never does, the deploy fails with Odoo's last 40 log lines.
- **TLS:** with `letsencrypt`, the first deploy asks Let's Encrypt for a certificate for `zill_hostname`, which must already resolve to the server with port 80 reachable. certbot renews it.

Result:

| Field | Example |
|---|---|
| `commit` | `"c523b2815122a0d4a111e7fd033b1a567903192c"`: the full SHA deployed |
| `commit_message` | `"Add the sample module"`: its first line |
| `url` | `"http://main-addons.zill.test"`, or `https://` with `letsencrypt` |
| `modules` | `["zill_sample"]`: the repository's modules, sorted |
| `database` | `"fresh"`, `"kept"` or `"copied"`: what the deploy did to the database. `keep` on a missing database reports `"fresh"` |

A deploy with a wrong deploy key fails at "Get the project's repository"; the key never appears in the output.

### `instance_remove`

Removes an instance without a trace, as "Removing an instance" in [server-layout.md](server-layout.md) lists. Removing an instance that does not exist succeeds.

Variables:

| Variable | Example | Meaning |
|---|---|---|
| `zill_instance_id` | `k3x9m2pa` | The instance to remove |
| `zill_hostname` | `main-addons.zill.test` | Its host name, to delete its certificate if it has one |

Result: `{}`.

### Later playbooks

Playbooks for database clones and backups are added here by the tasks that introduce them.
