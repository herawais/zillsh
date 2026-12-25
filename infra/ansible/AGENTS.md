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
├─ server-tools.yml      what the roles install on managed servers, with each one's license, for the About
│                        page: change it with any role that adds or drops a tool
├─ playbooks/            one file per entry in the playbook contract
├─ roles/
│  ├─ common/            supported release, zill group, /opt/zill
│  ├─ postgres/
│  ├─ nginx/             Nginx, its default HTTPS site and server-name hash sizes (a 253-character domain
│  │                     fits); what other files already set, read from nginx -T, in filter_plugins/nginx.py
│  ├─ uv/
│  ├─ odoo_deps/         what every Odoo version needs: packages, wkhtmltopdf, certbot, Python, the unit template;
│  │                     Zillsh's own Odoo modules in /opt/zill/addons (tasks/addons.yml, which deploy and configure
│  │                     also run): zillsh_login, for login links (files/zillsh_login; the token checks, without Odoo,
│  │                     in login_token.py)
│  ├─ mailcatcher/       Mailpit on 127.0.0.1, tagging mail with the SMTP user
│  ├─ odoo_source/       the shared Odoo source of a version, cloned by its first deploy
│  ├─ odoo_instance/     one instance: deploy (tasks/main.yml, its repositories in tasks/repositories.yml), configure
│  │                     (tasks/configure.yml), domains (tasks/domains.yml, shared with the deploy, certificates through
│  │                     Cloudflare's DNS in tasks/cloudflare.yml; tasks/domains_run.yml),
│  │                     stop and start (tasks/stop_run.yml, tasks/start_run.yml, the site in tasks/site.yml, the page in
│  │                     files/zillsh-stopped.html) and remove (tasks/remove.yml); the database a copy
│  │                     (tasks/copy.yml) or a backup (tasks/from_backup.yml) gives, neutralized by tasks/neutralize.yml;
│  │                     the checks of the engine's lists and texts, and each domain's result, in
│  │                     filter_plugins/odoo_instance.py; the ssh that gives a private submodule its key in
│  │                     files/submodule_ssh.py, which the runtime image has too
│  └─ backup/            rclone (tasks/main.yml); back up and restore an instance (tasks/backup.yml, tasks/restore.yml:
│                        the backup found and checked in tasks/find.yml, unpacked in tasks/unpack.yml, dropped in
│                        tasks/unpacked_absent.yml), to S3 or SFTP (the storage's checks in tasks/check_storage.yml, its
│                        credentials in tasks/credentials.yml, in tasks/secrets_folder.yml's folder); Odoo's zip of a
│                        backup (tasks/export.yml, built by files/odoo_zip.py); a backup folder on the server
│                        (tasks/folder_present.yml, tasks/folder_absent.yml, the folder's chain in filter_plugins/backup.py)
└─ tests/
   ├─ fixtures/sample_addons/   the test repository: one module, zill_sample
   ├─ sample-addons.sh          publishes it on the test server
   ├─ fake-certbot.sh           a fake certbot for the test server, whose names Let's Encrypt can't check
   ├─ private-submodules.sh     publishes a repository with private submodules on the test server
   ├─ test_submodule_ssh.py     the unit test of submodule_ssh.py: which key git's ssh gets
   ├─ test_odoo_zip.py          the unit test of odoo_zip.py: an archive cut short anywhere fails
   └─ test_zillsh_login.py      the unit test of zillsh_login's token checks, with a test vector T-107 shares
```

Only `ansible.builtin` modules are used so far, so there is no `requirements.yml`. Add one, with pinned versions, when a role first needs a collection.

## Testing

Run playbooks against the `testserver` service from `compose.dev.yml`: an Ubuntu container with systemd and SSH, logged into as `ubuntu`. Its state lives in the container, so `dc down` then `dc up -d --wait testserver` gives a fresh server. Run every playbook twice to prove it is idempotent; `instance_deploy` and `instance_configure` are the exceptions, since both always restart Odoo (and a deploy installs or updates modules); a second run must end in the same state.

**The `zillsh_login` module's unit test** checks its tokens without Odoo: the signature, the expiry, the instance and database, malformed tokens, the nonce file (processes and threads racing with one link), and the log filter. It runs in the `dev` service, whose Python has `cryptography`, and writes nothing beside the module:

```sh
dc run --rm --no-deps dev python3 infra/ansible/tests/test_zillsh_login.py
```

Timings on the test server (arm64, home network): a fresh bootstrap takes about 3 minutes. The first deploy of an Odoo version takes about 10 minutes: cloning Odoo takes about half, and building the packages that have no wheel (gevent, psycopg2, python-ldap and others) most of the rest. Deploying another instance of that version takes 4 to 5 minutes, since every instance builds its own packages. A redeploy with `keep` takes about 15 seconds, a removal about 5. `instance_configure` takes about 10 seconds, or about 3 minutes 10 seconds when the new settings stop Odoo from starting and it puts the previous ones back. `instance_domains` takes about 5 seconds with the fake certbot. `instance_stop` and `instance_start` take about 6 seconds each, a removal that keeps the database and the filestore about 8.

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

`tests/private-submodules.sh` publishes a repository with private submodules (decision 0018), beside it: `parent`, whose submodule `middle` has the submodule `shared` by the relative URL `../shared.git`. Each is `git@testserver:/srv/git/private/<name>.git`, branch `main`, with one module of its name, `zill_<name>`.

| Call | Does | Prints |
|---|---|---|
| `private-submodules.sh publish` | Recreates the three, `parent` still without its submodule, and forgets their keys | The commit at the head of `parent` |
| `private-submodules.sh link` | Pushes a commit to `shared`, to `middle` and to `parent`, each pinning the one before; the first call adds the submodules. Then one more to `shared` and to `middle`, which nothing pins | The commits of `parent`, `middle` and `shared` that `parent` leads to, a line each |
| `private-submodules.sh authorize <name> '<public key>'` | Lets that key fetch that one repository and no other, as GitHub's deploy keys do | Nothing |

**Caught mail** is in the bootstrapped test server's Mailpit, reachable only from the server itself (over SSH, or `dc exec testserver`). Mail an instance sends carries the tag `zill_<id>`; a test can place tagged mail without an instance:

```sh
curl -s -X POST http://127.0.0.1:8025/api/v1/send -H 'Content-Type: application/json' \
  -d '{"From": {"Email": "odoo@zill.test"}, "To": [{"Email": "a@zill.test"}], "Subject": "Hi", "Text": "Hi", "Tags": ["zill_k3x9m2pa"]}'
curl -s 'http://127.0.0.1:8025/api/v1/search?query=tag:zill_k3x9m2pa'
```

## Fake certbot

The test server's `zill.test` names resolve nowhere, so Let's Encrypt can't check them, and a run with `zill_tls: letsencrypt` would fail every certificate. `tests/fake-certbot.sh` installs a fake certbot on the test server, as `/usr/local/bin/certbot`, ahead of the real one on `PATH`. Like `sample-addons.sh`, it runs in the `dev` and the `e2e` service, needs only `sh`, `ssh`, `base64` and `tr`, and exits non-zero on failure.

| Call | Does |
|---|---|
| `fake-certbot.sh install [<name>...]` | Installs the fake, allowing only these names (none: every name fails), with an empty log |
| `fake-certbot.sh allow [<name>...]` | Replaces the allow list, `/etc/zillsh-test/certbot-allow`, with these names. The log stays |
| `fake-certbot.sh log` | Prints the log, `/etc/zillsh-test/certbot.log`: a line per certificate the fake made since `install`, below |
| `fake-certbot.sh uninstall` | Removes the fake, its allow list and its log: the real certbot is back. Certificates it issued stay |

On the server, the fake does what the playbooks ask of certbot, for the name in `--cert-name` (or `--domains`, `-d`). Of the other options it reads only `--force-renewal`, `--dns-cloudflare`, `--dns-cloudflare-credentials`, `--deploy-hook` and `--no-autorenew`:

- **`certonly`, and `renew --force-renewal`:** for a name on the allow list, a self-signed certificate, 90 days, made with `openssl`, in certbot's layout: `/etc/letsencrypt/live/<name>/` (`cert.pem`, `chain.pem`, `fullchain.pem`, `privkey.pem`) and `/etc/letsencrypt/renewal/<name>.conf`. Any other name fails, exit 1, with certbot's own failure text, whose `Detail` line is `DNS problem: NXDOMAIN looking up A for <name> - check that a DNS record exists for this domain`. `certonly` for a name that has a certificate leaves it, unless `--force-renewal` is given, and `renew` without `--force-renewal` does nothing, as certbot does when a certificate isn't due.
- **Through Cloudflare's DNS,** with `--dns-cloudflare`: first, `--dns-cloudflare-credentials` (`<file>` or `=<file>`) must name a file that is root's, mode 0600, in a folder that is root's, mode 0700, and holds a `dns_cloudflare_api_token = <token>` line; otherwise it fails, exit 1, saying which. The fake never reads the token or calls Cloudflare. The allow list then works as for HTTP, by exact name: allow `www.cf.zill.test` as any other name. A name not on it fails with the `Detail` `DNS problem: NXDOMAIN looking up TXT for _acme-challenge.<name> - check that a DNS record exists for this domain`.
- **The log:** each certificate made adds a line, `<issued or renewed> <name> by <http or dns-cloudflare>`, for example `issued www.cf.zill.test by dns-cloudflare`. `renewed` is a certificate made for a name that had one. `dns-cloudflare` means the certificate was made through Cloudflare's DNS and its credentials passed the checks above; `http` means it wasn't. Failures add nothing.
- **Renewal settings,** in `/etc/letsencrypt/renewal/<name>.conf` under `[renewalparams]`, as certbot keeps them, but only these: `authenticator` (`nginx` or `dns-cloudflare`), `installer = nginx` and `renew_hook` (the deploy hook) for `nginx`, `dns_cloudflare_credentials` for `dns-cloudflare`, and `autorenew = False` with `--no-autorenew`. `certonly` rewrites them from its command line, dropping the others, as certbot's `update_configuration` does: an HTTP `certonly --force-renewal` of a certificate made through Cloudflare's DNS leaves `authenticator = nginx` and no `autorenew = False`. `renew` reuses them: a `dns-cloudflare` certificate renews through the stored credentials file, and fails with `File not found` once that file is gone, as certbot would.
- **`delete`:** removes the certificate's files.

```sh
dc run --rm dev infra/ansible/tests/fake-certbot.sh install main-t083.zill.test www-t083.zill.test
dc run --rm dev infra/ansible/tests/fake-certbot.sh log      # issued www-t083.zill.test by http
```

A spec tells that a certificate came through Cloudflare's DNS by the log line `issued <name> by dns-cloudflare` (or `renewed …`), from `fake-certbot.sh log`, as `execFileSync` returns it.

`curl -k` reaches a domain's HTTPS through the test server with `--connect-to`, which keeps the name for SNI: `curl -sk --connect-to www-t083.zill.test:443:testserver:443 https://www-t083.zill.test/`.

The test server is a container only because developers run nothing natively. Real managed servers are never containers.

## Commands

`dc` is `docker compose -f compose.dev.yml`.

```sh
dc up -d --wait testserver                                            # start, or reset after dc down
dc run --rm dev ansible-lint infra/ansible                            # lint
dc run --rm --no-deps dev python3 infra/ansible/tests/test_zillsh_login.py   # zillsh_login's unit test
dc run --rm --no-deps dev python3 infra/ansible/tests/test_odoo_zip.py       # odoo_zip.py's unit test
dc run --rm --no-deps dev python3 infra/ansible/tests/test_submodule_ssh.py  # submodule_ssh.py's unit test
dc run --rm dev infra/ansible/run-on-testserver.sh server_bootstrap   # run a playbook, print result.json
dc run --rm dev infra/ansible/run-on-testserver.sh server_bootstrap -v --check   # extra options go to ansible-playbook
dc run --rm -T dev infra/ansible/run-on-testserver.sh instance_deploy - <vars.json   # the playbook's variables from standard input
dc exec testserver bash                                               # inspect the server as root
```

`run-on-testserver.sh` exits with the playbook's exit code, so a failed run is visible to scripts. With `-`, keep the variables file outside the repository when it holds a deploy key: it is a private key.
