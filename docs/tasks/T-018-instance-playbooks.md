---
id: T-018
title: Instance deploy and remove playbooks
area: ansible
status: done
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

**Done.** All seven acceptance criteria were run and pass, last on a fresh test server (arm64) bootstrapped from scratch:

1. ansible-lint: 0 failures, 0 warnings, production profile.
2. Deploying the fixture at 17.0 with a deploy key exits 0 in 578 s, the first deploy of 17.0 on that server. The result holds commit `c523b28…`, `http://a-sample-addons.zill.test` and `["zill_sample"]`.
3. `curl -H 'Host: a-sample-addons.zill.test' http://127.0.0.1/web/login` gives 200 with Odoo's login form. `base` and `zill_sample` are `installed`. A websocket upgrade through Nginx gives 101.
4. With two instances, each user, against the other: home, `odoo.conf` and deploy key "Permission denied". The other database refuses with "no CONNECT privilege", and the other role fails peer authentication. The user cannot create databases, `sudo -l` says "not allowed", the password is locked, and the shared source is read-only.
5. After a row was written and `sample-addons.sh commit` ran, a `keep` deploy (13 s) reports the new commit and "Second build", and the row survives. A deploy pinned to `c523b28` checks out that commit.
6. Removing every instance exits 0 and leaves no user, group, home, unit link, site, database, role or file owned by the deleted user. A second run exits 0 with `changed=0`.
7. A wrong key fails at "Get the project's repository" with "Permission denied (publickey)". No line of the key appears in any log, at default verbosity or at `-vvv`.

Also checked: a deploy without demo data (`demo = f`); a deploy with no key; the HTTPS site with a self-signed certificate planted where certbot puts its own (port 80 redirects, HTTPS gives 200, websocket gives 101, `url` is `https://`). certbot itself could not be tested: test host names have no public DNS.

**Open decisions:** used the defaults for 6 (16.0 to 19.0), 8 (`http://` or `https://<hostname>`, one certbot certificate per host name), 19 (threaded, gevent port only reserved, Python per version, 2 GB), 20 (fresh database with demo data, `base` plus every module) and 21 (deploy key; the git host's key accepted on first contact, in each instance user's own `known_hosts`).

**Choices made here:**

- **pip, not uv, installs the requirements.** Odoo 16.0 and 17.0 pin PyPDF2 1.26.0, whose sdist is a pre-POSIX tar that uv cannot unpack. uv still makes the venv (`--seed`, for pip).
- **Build constraint for 16.0 and 17.0: `Cython==3.0.0rc2`.** Their gevent 21.8.0 has no Linux wheel on any architecture and requires `Cython >= 3.0a9`. The 3.0 alphas are gone from PyPI, and Cython 3.0.0 and later cannot compile it. pip 26 applies the constraint from a root-owned `build-constraints.txt` in the instance's home.
- **`keep` runs `-i` and `-u` on the repository's modules**, so a module new to the repository gets installed. `keep` on a missing database acts like `fresh`. After Odoo runs, the deploy checks every module is `installed`, because Odoo can skip a module and still exit 0.
- **Every instance database revokes `CONNECT` from `PUBLIC`.** Without it, peer authentication lets any instance user into any database.
- **Odoo 19 takes `--with-demo`;** 16.0 to 18.0 take `--without-demo=all`.
- **Nginx has no long-polling location**, which differs from the task text. Odoo 16.0 and later have no `/longpolling` path, and threaded Odoo serves everything on the HTTP port. `/websocket` gets the upgrade headers.
- **certbot runs `certonly --nginx`** with a reload hook. Ansible writes the whole site, so certbot never edits it.
- **Removal also deletes the user's files** in `/tmp`, `/var/tmp`, `/dev/shm` and cron's spool. Only journal lines remain. The layout says so.
- **`run-on-testserver.sh <playbook> -`** reads the playbook's variables from standard input, so a vars file holding a key stays outside the repository.

**Outside this task, same area (its own commit):** the uv binaries T-004 installed belonged to uid 1001, carried over from the release archive. A user later created with that uid would own a program root runs. The `uv` role now unpacks as root and repairs existing servers on their next bootstrap (one change there, then `changed=0`).

**For the engine (T-021):** pass every contract variable, `""` where empty. A deploy always reports changes. Timings: about 10 minutes for the first deploy of a version on a server, 4 to 5 for another instance, about 15 seconds for a `keep` redeploy, about 5 for a removal. A failed start ends with Odoo's last 40 log lines. The fixture and its calls are documented in `infra/ansible/AGENTS.md`: publish, then `authorize '<public key>'`, then `commit` for a second build.

**Proposed follow-up:** a shared, root-built wheel cache per Odoo version would cut the minutes each instance spends building the same packages. A cache instances can write would let one instance plant packages for another, which is why there is none now.
