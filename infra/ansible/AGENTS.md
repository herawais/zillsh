# Ansible (`infra/ansible`)

The playbooks and roles that turn an Ubuntu server into a Zillsh-managed server and run Odoo instances on it natively. The engine calls these playbooks; nothing else touches managed servers.

Read the root [AGENTS.md](../../AGENTS.md) first.

## Owns

- Everything in `infra/ansible/`.
- [docs/architecture/playbook-contract.md](../../docs/architecture/playbook-contract.md): what each playbook takes and returns.
- [docs/architecture/server-layout.md](../../docs/architecture/server-layout.md): what a managed server looks like.

## Does not touch

`apps/`, other folders in `infra/`, the compose files.

## Contracts

**Writes** the playbook contract. The engine calls only what it describes. When you add or change a playbook, its variables or its result, update the contract in the same branch. Changing a variable or result field the engine already uses breaks the engine: add a new field instead, or say so in your Notes so the owner can plan the engine task.

**Writes** the server layout. Every path, user, unit and vhost name a role creates follows it.

## Conventions

- **Target:** Ubuntu LTS only, the releases in [open.md](../../docs/decisions/open.md) decision 1. No other distro, no Docker.
- **Idempotent.** A second run reports `changed=0`. Prefer modules to `command` and `shell`; when you must use them, set `changed_when` and `creates`.
- **One role per concern:** `common`, `postgres`, `nginx`, `uv`, and from M2 `odoo_deps`, `odoo_source`, `odoo_instance`, `backup`, `mailcatcher`, `monitoring`.
- **Playbooks are thin.** A playbook checks its inputs, applies roles and writes its result. Logic lives in roles.
- **Variables:** role variables are prefixed with the role name, such as `postgres_version`. Variables from the engine start with `zill_`.
- **Secrets:** any task that handles a secret has `no_log: true`.
- **Task names** are shown to users as the live log. Write them so a user understands what is happening: "Install Postgres", not "apt".
- **Collections** are pinned in `requirements.yml`.
- **Lint:** `ansible-lint` passes on the production profile.

## Target layout

Created by T-004. Folders appear when they first hold a file.

```
infra/ansible/
├─ ansible.cfg           loaded because the engine runs Ansible from this folder
├─ .ansible-lint         production profile
├─ run-on-testserver.sh  runs a playbook against the test server the way the engine does
├─ playbooks/            one file per entry in the playbook contract
├─ roles/
│  ├─ common/            supported release, zill group, /opt/zill
│  ├─ postgres/
│  ├─ nginx/
│  ├─ uv/
│  ├─ odoo_deps/         what every Odoo version needs: packages, wkhtmltopdf, certbot, Python, the unit template
│  ├─ mailcatcher/       Mailpit on 127.0.0.1, tagging mail with the SMTP user
│  ├─ odoo_source/       the shared Odoo source of a version, cloned by its first deploy
│  ├─ odoo_instance/     one instance: deploy (tasks/main.yml, its repositories in tasks/repositories.yml), configure
│  │                     (tasks/configure.yml) and remove (tasks/remove.yml); the checks of the engine's lists and texts
│  │                     in filter_plugins/odoo_instance.py
│  └─ backup/            rclone (tasks/main.yml); back up and restore an instance (tasks/backup.yml, tasks/restore.yml)
└─ tests/
   ├─ fixtures/sample_addons/   the test repository: one module, zill_sample
   └─ sample-addons.sh          publishes it on the test server
```

Only `ansible.builtin` modules are used so far, so there is no `requirements.yml`. Add one, with pinned versions, when a role first needs a collection.

## Testing

Run playbooks against the `testserver` service from `compose.dev.yml`: an Ubuntu container with systemd and SSH, logged into as `ubuntu`. Its state lives in the container, so `dc down` then `dc up -d --wait testserver` gives a fresh server. Run every playbook twice to prove it is idempotent; `instance_deploy` and `instance_configure` are the exceptions, since both always restart Odoo (and a deploy installs or updates modules); a second run must end in the same state.

Timings on the test server (arm64, home network): a fresh bootstrap takes about 3 minutes. The first deploy of an Odoo version takes about 10 minutes: cloning Odoo takes about half, and building the packages that have no wheel (gevent, psycopg2, python-ldap and others) most of the rest. Deploying another instance of that version takes 4 to 5 minutes, since every instance builds its own packages. A redeploy with `keep` takes about 15 seconds, a removal about 5. `instance_configure` takes about 10 seconds, or about 3 minutes 10 seconds when the new settings stop Odoo from starting and it puts the previous ones back.

## Test fixture

`tests/fixtures/sample_addons/` is a small repository with one module, `zill_sample` (it depends on `base` and needs the Python package `tabulate`, listed in the repository's `requirements.txt`). `tests/sample-addons.sh` publishes it on the test server as **`git@testserver:/srv/git/sample_addons.git`**, branch **`main`**, served by a `git` user whose shell is `git-shell`. Engine and web tests deploy it at Odoo **17.0**.

| Call | Does | Prints |
|---|---|---|
| `sample-addons.sh publish` | Creates the `git` user if needed and recreates the repository with only `main` and one commit, always the same: `c523b2815122a0d4a111e7fd033b1a567903192c`, "Add the sample module" | The commit at the head of `main` |
| `sample-addons.sh authorize '<public key>'` | Lets that OpenSSH public key (a project's deploy key) fetch the repository, every branch. Keys stay authorized across `publish` | Nothing |
| `sample-addons.sh commit ['<message>']` | Pushes a new commit to `main` (a line added to `CHANGES.md`; the modules do not change) | The new commit |
| `sample-addons.sh branch <name>` | Creates branch `<name>`, or resets it, at the head of `main`. For a staging branch in the same project as production: `branch staging` | The commit at the head of `<name>` |

The script runs in the `dev` and the `e2e` service alike: it needs only `sh`, `ssh`, `tar`, `base64` and `sed`, and reaches the test server as `ubuntu` with the dev key (`ZILL_TESTSERVER_KEY`, `/keys/known_hosts`). It exits non-zero on failure. The test server needs nothing beforehand, not even a bootstrap.

```sh
dc run --rm dev infra/ansible/tests/sample-addons.sh publish          # by hand
```

From a test, call it by path, without a shell, with the public key as one argument:

```ts
// dev service (engine tests): the repository is at /workspace
execFileSync('/workspace/infra/ansible/tests/sample-addons.sh', ['authorize', publicKey]);
// e2e service (Playwright): the working directory is /workspace/apps/web
execFileSync('../../infra/ansible/tests/sample-addons.sh', ['commit', 'Second build']);
```

The deployed instance answers through the test server's Nginx under its host name, for example `curl -H 'Host: main-sample-addons.zill.test' http://testserver/web/login` from the `e2e` service.

**Caught mail** is in the bootstrapped test server's Mailpit, reachable only from the server itself (over SSH, or `dc exec testserver`). Mail an instance sends carries the tag `zill_<id>`; a test can place tagged mail without an instance:

```sh
curl -s -X POST http://127.0.0.1:8025/api/v1/send -H 'Content-Type: application/json' \
  -d '{"From": {"Email": "odoo@zill.test"}, "To": [{"Email": "a@zill.test"}], "Subject": "Hi", "Text": "Hi", "Tags": ["zill_k3x9m2pa"]}'
curl -s 'http://127.0.0.1:8025/api/v1/search?query=tag:zill_k3x9m2pa'
```

The test server is a container only because developers run nothing natively. Real managed servers are never containers.

## Commands

`dc` is `docker compose -f compose.dev.yml`.

```sh
dc up -d --wait testserver                                            # start, or reset after dc down
dc run --rm dev ansible-lint infra/ansible                            # lint
dc run --rm dev infra/ansible/run-on-testserver.sh server_bootstrap   # run a playbook, print result.json
dc run --rm dev infra/ansible/run-on-testserver.sh server_bootstrap -v --check   # extra options go to ansible-playbook
dc run --rm -T dev infra/ansible/run-on-testserver.sh instance_deploy - <vars.json   # the playbook's variables from standard input
dc exec testserver bash                                               # inspect the server as root
```

`run-on-testserver.sh` exits with the playbook's exit code, so a failed run is visible to scripts. With `-`, keep the variables file outside the repository when it holds a deploy key: it is a private key.
