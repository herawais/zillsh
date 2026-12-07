# Ansible (`infra/ansible`)

The playbooks and roles that turn an Ubuntu server into a Zill-managed server and run Odoo instances on it natively. The engine calls these playbooks; nothing else touches managed servers.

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
└─ roles/
   ├─ common/            supported release, zill group, /opt/zill
   ├─ postgres/
   ├─ nginx/
   ├─ uv/
   └─ odoo_deps/         what every Odoo version needs: packages, wkhtmltopdf, certbot, Python, the unit template
```

Only `ansible.builtin` modules are used so far, so there is no `requirements.yml`. Add one, with pinned versions, when a role first needs a collection.

## Testing

Run playbooks against the `testserver` service from `compose.dev.yml`: an Ubuntu container with systemd and SSH, logged into as `ubuntu`. Its state lives in the container, so `dc down` then `dc up -d --wait testserver` gives a fresh server. Avoid `dc down -v`: it also tries to delete the `zill-pnpm-store` volume every checkout shares. Run every playbook twice to prove it is idempotent.

A fresh bootstrap takes about 3 minutes on the test server, most of it packages, wkhtmltopdf and the two Pythons.

The test server is a container only because developers run nothing natively. Real managed servers are never containers.

## Commands

`dc` is `docker compose -f compose.dev.yml`.

```sh
dc up -d --wait testserver                                            # start, or reset after dc down
dc run --rm dev ansible-lint infra/ansible                            # lint
dc run --rm dev infra/ansible/run-on-testserver.sh server_bootstrap   # run a playbook, print result.json
dc run --rm dev infra/ansible/run-on-testserver.sh server_bootstrap -v --check   # extra options go to ansible-playbook
dc exec testserver bash                                               # inspect the server as root
```

`run-on-testserver.sh` exits with the playbook's exit code, so a failed run is visible to scripts.
