---
id: T-018
title: Instance deploy and remove playbooks
area: ansible
status: todo
depends_on: [T-017]
---

# T-018: Instance deploy and remove playbooks

## Goal

One playbook deploys a commit of a project's branch as a native Odoo instance with its own Linux user, venv, database and Nginx site; another removes an instance without a trace. The engine (T-021) calls them for every build.

## Context

- [infra/ansible/AGENTS.md](../../infra/ansible/AGENTS.md)
- [server-layout.md](../architecture/server-layout.md): Per instance, How the pieces connect, Isolation, Removing an instance
- [playbook-contract.md](../architecture/playbook-contract.md)
- [open.md](../decisions/open.md): decisions 6, 8, 19, 20 and 21

## Deliverables

- **Contract entries** in `playbook-contract.md` for both playbooks, with exactly these variables (all from the engine):

  `instance_deploy`

  | Variable | Example | Meaning |
  |---|---|---|
  | `zill_instance_id` | `k3x9m2pa` | 8 lowercase letters and digits; every name derives from it |
  | `zill_odoo_version` | `17.0` | One of the supported versions |
  | `zill_http_port`, `zill_gevent_port` | `8100`, `8101` | Chosen by the api, unique per server |
  | `zill_repo_url` | `git@github.com:acme/addons.git` | SSH or HTTPS |
  | `zill_repo_branch` | `main` | |
  | `zill_repo_commit` | `""` or a SHA | Empty: the branch's current head |
  | `zill_deploy_key` | private key or `""` | Empty for a public HTTPS repository. Secret: `no_log` |
  | `zill_hostname` | `main-addons.zill.test` | The instance's host name |
  | `zill_tls` | `none` or `letsencrypt` | |
  | `zill_tls_email` | `ops@acme.test` | Required for `letsencrypt` |
  | `zill_database` | `fresh` or `keep` | `fresh`: drop and create it, then install. `keep`: update. M2 always sends `fresh` |
  | `zill_demo` | `true` | Demo data when the database is created |

  Result: `commit` (SHA deployed), `commit_message` (first line), `url`, `modules` (the repository's modules, sorted).

  `instance_remove`: `zill_instance_id`, `zill_hostname`. Result: `{}`. Removing an instance that does not exist succeeds.
- **Roles** `odoo_source` and `odoo_instance` (names as in the brief's role list), implementing:
  - **Odoo source:** if `/opt/zill/src/<version>/odoo` is missing, a shallow clone of that branch of `https://github.com/odoo/odoo.git`. An existing checkout is never updated by a deploy (server layout: updating is an explicit action).
  - **The instance:** the Linux user `zill_<id>` in group `zill`, its home and folders as in the layout; the deploy key (0600, owned by the instance user) when given; the repository cloned or fetched as the instance user (accepting the git host's key on first contact, per instance), at the commit or branch head, with submodules; a venv made by the instance user with `/opt/zill/python`, with Odoo's `requirements.txt` and the repository's `requirements.txt` installed **as the instance user**, never as root; `odoo.conf` (0600) with the database, filter, disabled database manager, proxy mode, ports, `data_dir`, and the addons path: Odoo's addons, then every folder in the repository that directly holds modules; `instance.env` for the template unit.
  - **Database:** the Postgres role and database `zill_<id>` (peer authentication, no password). `fresh`: terminate its connections, drop, create, then `odoo-bin -i base,<repository modules> --stop-after-init`, with or without demo data. `keep`: `-u <repository modules> --stop-after-init`.
  - **Run and serve:** enable and restart `zill-odoo@<id>`, wait until `/web/login` answers on the HTTP port; the Nginx vhost `zill-<id>.conf` for `zill_hostname` (Odoo's long-polling and websocket paths included); with `letsencrypt`, a certificate from certbot for the host name.
  - **Remove:** everything listed under "Removing an instance" in the layout.
- **A test fixture:** `infra/ansible/tests/fixtures/sample_addons/` with one small installable module, and a script that publishes it as a git repository on the test server (a `git` user and `/srv/git/sample_addons.git`, reachable as `git@testserver:/srv/git/sample_addons.git`), authorizing a given deploy key. Engine and web tests reuse it.

## Acceptance criteria

1. ansible-lint passes on the production profile.
2. On the bootstrapped test server, deploying the fixture repository at Odoo 17.0 with a deploy key exits 0, and the result reports the commit, the URL and the fixture's module.
3. On the test server, `curl -H 'Host: <hostname>' http://127.0.0.1/web/login` returns 200 with Odoo's login page, and the fixture module is installed in the instance's database.
4. The instance user cannot read another instance's home or `odoo.conf`, cannot connect to another instance's database, and has no sudo rights (checked with two deployed instances).
5. Deploying the same instance again with a new commit pushed to the fixture repository reports the new commit; with `zill_database: keep`, data created between the two deploys survives.
6. `instance_remove` leaves no user, home, unit, vhost, database or role behind; running it again exits 0.
7. A deploy with a wrong deploy key fails, and the playbook output never contains the key.

## Out of scope

Staging copies of production (M3), backups (M4), Odoo Enterprise, custom domains, updating the Odoo source.

## Notes
