# Managed server layout

> **Status: proposal.** Build to it as written (open decision 3 in [open.md](../decisions/open.md)). The owner may change it. Owned by the ansible area.

What a server looks like once Zillsh manages it. The ansible roles create exactly this, and the engine relies on these names.

## Access

Zillsh connects over SSH as a user with passwordless sudo, or as root. Zillsh does not change the server's SSH or firewall settings.

The bootstrap checks this first, without sudo. If the user is neither root nor has sudo without a password, it stops before anything runs as root, with "The user `<user>` needs sudo without a password, or log in as root."

No user on the server may be named `zill`: that user's private group would be the shared group every instance joins. The bootstrap stops with an explanation if it finds one.

## Server-wide

| Thing | Where |
|---|---|
| Zillsh's root | `/opt/zill/` |
| The Zillsh host itself | Can also be a managed server ("This server"): Zillsh's own install stays in `/opt/zillsh/`, beside `/opt/zill/` |
| Shared Odoo source | `/opt/zill/src/<version>/odoo/`, for example `/opt/zill/src/17.0/odoo/`: a shallow clone of that branch of `github.com/odoo/odoo`, made by the first deploy of the version on the server |
| Shared group | `zill`. Every instance user is a member |
| Postgres | One native cluster from the Ubuntu package, the version that release ships (see [By Ubuntu release](#by-ubuntu-release)): `main`, on port 5432, run by its own unit `postgresql@<version>-main`. The postgres role creates `main` when the package didn't, beside the Zillsh installer's own cluster on 5433 ("This server" without Docker). See [Postgres's cluster is checked](#postgress-cluster-is-checked) |
| Nginx | From the Ubuntu package. Zillsh's vhosts are named `zill-*` and Zillsh touches no others |
| uv | `/opt/zill/uv/<version>/`, linked from `/usr/local/bin/uv` and `/usr/local/bin/uvx` |
| Python for Odoo | `/opt/zill/python/`, installed by `uv` as root: one interpreter per Python version the supported Odoo versions need (3.10 for 16.0 and 17.0, 3.12 for 18.0 and 19.0). Readable by everyone, writable by root only. No system Python is used for Odoo |
| Build packages | From Ubuntu: a compiler and the headers Odoo's Python requirements build against (libpq, LDAP, SASL, XML and image libraries), `git`, `acl`, and fonts for PDF reports |
| wkhtmltopdf | Package `wkhtmltox` 0.12.6.1-3 with patched Qt, the jammy build from the wkhtmltopdf packaging releases, on 24.04 and 26.04 alike: `/usr/local/bin/wkhtmltopdf` |
| certbot | From the Ubuntu package, with its Nginx plugin |
| rclone | Package `rclone` 1.76.0, the official build from rclone's GitHub releases: `/usr/bin/rclone`. See [Backups](#backups) |
| Instance unit template | `/etc/systemd/system/zill-odoo@.service`, see [The unit template](#the-unit-template) |
| Mail catcher | Mailpit, `/opt/zill/mailpit/<version>/mailpit`, run by `zill-mailpit.service` as a dynamic user (open decision 11). SMTP on 127.0.0.1:1025, its API and web UI on 127.0.0.1:8025. Any SMTP user name is accepted and becomes the message's tag. Messages in `/var/lib/zill-mailpit/`, the newest 500 kept |

The shared source belongs to root and is readable by the `zill` group. No instance can write to it. Odoo Enterprise is not shared: it is one of an instance's attached repositories, checked out in that instance's home.

**Updating the shared source changes the code under every instance of that version on the server, production included.** It is therefore its own explicit action and never part of an update.

### Postgres's cluster is checked

On Ubuntu the unit `postgresql` is only an umbrella: it runs `/bin/true`, and succeeds whether its clusters start or not. So the bootstrap starts and enables the cluster's own unit, `postgresql@<version>-main`, beside the umbrella, then checks the cluster answers: as `postgres`, `psql -c 'select 1'` through the unix socket of port 5432, retried for about 10 seconds while it comes up.

A cluster that can't start (a broken certificate, say) fails the bootstrap there, with "Postgres's cluster main (<version>) on port 5432 doesn't start." and the last 20 lines of `/var/log/postgresql/postgresql-<version>-main.log`. The server never becomes ready, instead of its first instance failing to reach Postgres.

## By Ubuntu release

Managed servers run Ubuntu 24.04 or 26.04 (open decision 1). The layout above is the same on both, and so are the package names, wkhtmltopdf's jammy build and the Python `uv` installs for Odoo. What differs:

| Thing | 24.04 | 26.04 |
|---|---|---|
| Postgres, from Ubuntu's `postgresql` | 16: `/etc/postgresql/16/main/`, data in `/var/lib/postgresql/16/main/` | 18: `/etc/postgresql/18/main/`, data in `/var/lib/postgresql/18/main/` |
| GCC, which builds packages that have no wheel | 13 | 15. It defaults to C23 and makes errors of old C's warnings, so Odoo 16.0's packages build with `CFLAGS=-std=gnu17 -Wno-error=incompatible-pointer-types -Wno-error=int-conversion -Wno-error=implicit-function-declaration -Wno-error=implicit-int`, for reportlab 3.5.59. Other Odoo versions build as on 24.04 |
| `sudo` | sudo | sudo-rs |
| System Python, which Ansible uses and Odoo never does | 3.12 | 3.14 |

A backup taken on 26.04 doesn't restore onto a 24.04 server: see [Backups](#backups).

## Per instance

The API gives each instance an **id**: 8 lowercase letters and digits, for example `k3x9m2pa`. Every name derives from it.

| Thing | Name |
|---|---|
| Linux user and its group | `zill_<id>`, a system user with `/bin/bash` (for the web shell), no password, member of `zill` |
| Home | `/opt/zill/instances/<id>/`, mode 0750. Everything in it belongs to the instance user unless noted |
| Python venv | `/opt/zill/instances/<id>/venv/`, made by the instance user from `/opt/zill/python`. Holds Odoo's, the repositories' and the instance's own packages; on Odoo 16.0 and 17.0 also `setuptools<82`, for gevent's `pkg_resources` |
| Package caches | `/opt/zill/instances/<id>/.cache/` (pip, uv): each instance downloads and builds its own packages, so no instance can plant one for another |
| Attached repositories, with submodules | `/opt/zill/instances/<id>/repos/<repo id>/`, mode 0750, one per repository the instance has, Enterprise included, `<repo id>` being the repository's 8 lowercase letters and digits. Each holds its branch only, checked out at the deployed commit (a detached head). A repository no longer attached is deleted by the next update |
| Deploy keys | `/opt/zill/instances/<id>/.ssh/repo_<repo id>`, mode 0600, one per repository with an SSH URL and a key, used for that repository only. During an update's fetch, the key it brings sits beside it as `repo_<repo id>.new` until every fetch succeeded. Deleted with the repository |
| Git hosts' keys | `/opt/zill/instances/<id>/.ssh/known_hosts`, accepted on first contact (open decision 21) |
| Odoo data directory (filestore, sessions) | `/opt/zill/instances/<id>/data/` |
| Odoo config | `/opt/zill/instances/<id>/odoo.conf`, mode 0600 |
| Build constraints | `/opt/zill/instances/<id>/build-constraints.txt`, owned by root: build dependencies pip must use for the instance's Odoo version when it builds a package that has no wheel |
| The instance's Python requirements | `/opt/zill/instances/<id>/extra-requirements.txt`, owned by root, mode 0644: the instance's own requirements text, comments included, as the last update or `instance_configure` installed it. The next run uninstalls the packages it no longer lists. Empty when there are none |
| Unit environment | `/opt/zill/instances/<id>/instance.env`, owned by root: `ZILL_ODOO_SOURCE`, the instance's shared Odoo source, for example `/opt/zill/src/17.0/odoo` |
| systemd unit | `zill-odoo@<id>.service`, from the one template unit |
| Postgres role | `zill_<id>` |
| Database | `zill_<id>`. Created with only `base` installed, see [The database](#the-database) |
| Nginx vhost | `/etc/nginx/sites-available/zill-<id>.conf`, linked into `sites-enabled` |
| Certificate, with Let's Encrypt | `/etc/letsencrypt/live/<host name>/`, certbot's certificate named after the host name |
| Ports | One HTTP port and one gevent port, chosen by the API, listening on 127.0.0.1 only. Threaded Odoo (`workers = 0`, the default) leaves the gevent port unused; prefork Odoo (`workers` above 0, from the instance's settings) serves websockets on it (open decision 19) |
| Logs | journald: `journalctl -u zill-odoo@<id>` |

## How the pieces connect

- **Database access uses peer authentication.** The Linux user `zill_<id>` connects over the unix socket as the Postgres role of the same name. There is no database password anywhere. The role owns its one database and can neither create databases nor connect to another instance's: every instance database revokes `CONNECT` from `PUBLIC`.
- **Odoo config** sets the database name, a database filter matching only that database, the database manager disabled (and a random `admin_passwd`, made on the first deploy and kept), proxy mode on, threaded mode (`workers = 0`), both ports on 127.0.0.1, `data_dir`, and the addons path.
  - **The addons path,** in this order: each Addons repository in the order the instance lists them, then the Enterprise repository, then Odoo's own addons (`/opt/zill/src/<version>/odoo/odoo/addons` and `…/odoo/addons`). Each repository adds every folder in it that directly holds modules, sorted (hidden folders, symbolic links and folders inside modules are not searched). A module in two repositories loads from the first.
  - **The instance's own lines** follow Zillsh's, under the comment `; From the instance's configuration in Zillsh.`, as the instance's text gives them, comments included. They never set a key Zillsh writes, nor one key twice, since Odoo refuses a file with a key twice; a `workers` line replaces Zillsh's `workers = 0` in place.
- **Nginx** sends every request to the HTTP port. Websockets (`/websocket`) go there too while Odoo runs threaded, which serves both on one port, and to the gevent port when `workers` is above 0 (open decision 19). Uploads may be as large as Odoo's own limit, 128 MB. Odoo is never reachable except through Nginx. With Let's Encrypt, port 80 redirects to HTTPS.
- **systemd** runs Odoo as `zill_<id>` from the template unit, with a memory limit per instance.
- **Mail** of instances off production goes to Mailpit: `odoo.conf` sends it to 127.0.0.1:1025 as the SMTP user `zill_<id>`, so each message is tagged `zill_<id>`. Production instances use Odoo's own outgoing mail settings. Outgoing mail servers set up in an instance's database take precedence over `odoo.conf`.

## The database

Creating an instance creates a ready database, as Odoo's own database manager does, with nothing of the repositories in it:

1. The database is dropped if it exists, with the files of the dropped one, and created empty, owned by the instance's role.
2. Odoo installs only `base` (and the modules `base` installs on its own), with demo data only when asked, and the instance's language when it is not `en_US`.
3. The `admin` user gets that language and the password the api generated; the main company gets the instance's country, if any, and that country's currency.

Updates never install modules: users install them from Odoo's Apps. An update upgrades only the modules it is asked to, or all of them. A repository detached from the instance leaves its modules installed: users uninstall them in Odoo first.

## Copying an instance

An instance's database can be made a copy of another instance's on the same server, at the same Odoo version (open decision 23). The copy is made while the source keeps running, and the source is only read:

1. The target's database is dropped and created empty, owned by the target's role. The source's database is streamed into it with `pg_dump` and `pg_restore`, every object owned by the target's role, without the source's grants.
2. The source's `data/filestore/zill_<source id>/` is copied to the target's `data/filestore/zill_<target id>/`, owned by the target's user. Sessions are not copied.
3. Odoo's own `neutralize` runs on the copy: mail servers disabled and their credentials removed, scheduled actions stopped, webhooks cut, `database.is_neutralized` set. When the copy's mail is caught, the mail server neutralizing adds at host `invalid` is removed, so `odoo.conf`'s Mailpit applies.
4. The copy gets its own `database.secret`, `database.uuid` and `web.base.url`, as Odoo's own database duplication does, so tokens signed on the copy are worthless in the source.

## The unit template

`zill-odoo@<id>.service` runs `venv/bin/python $ZILL_ODOO_SOURCE/odoo-bin -c odoo.conf` as `zill_<id>`, in the instance's home, with `ZILL_ODOO_SOURCE` read from `instance.env`. It starts after Postgres and restarts 5 seconds after a failure.

- **Memory:** `MemoryMax=2G` (open decision 19). systemd does not read resource limits from environment files, so a different limit for one instance is a drop-in in `/etc/systemd/system/zill-odoo@<id>.service.d/`.
- **Sandboxing:** `NoNewPrivileges`, `PrivateTmp`, and `ProtectSystem=strict` with only the instance's home writable.

## Isolation

- An instance user has no sudo rights and no password.
- An instance user cannot read another instance's home, config or database.
- Mailpit's API has no authentication: any user on the server, instance users included, can read every instance's caught mail through 127.0.0.1:8025, and send mail with any tag.
- A person gets a shell on an instance only through Zillsh's web shell, which runs as that instance's user.

## Backups

A backup goes from the server straight to the team's S3-compatible storage, copied by rclone; the control plane never holds it. A backup is two objects under its key: `database.dump`, the database in `pg_dump`'s custom format, and `filestore.tar.gz`, the contents of `data/filestore/zill_<id>/`.

| Thing | Where |
|---|---|
| Storage credentials, during a backup or restore only | `/run/zill-rclone.<random>/rclone.conf`: root's, mode 0600 in a 0700 folder, in memory, removed when the run ends. A run that is killed cannot remove it: the first backup or restore on the server more than a day later does, or a restart |
| The backup being restored | Database `zill_<id>_restore` and folder `data/filestore/zill_<id>_restore/`, owned like the instance's own, until they are swapped in |
| What a restore replaced | Database `zill_<id>_old` and folder `data/filestore/zill_<id>_old/`, until the restore ends |

`pg_dump`, `pg_restore` and `tar` run as the instance's user and role, so a backup can neither read nor write anything outside its instance. rclone runs as root, so no instance can read the credentials. Nothing passes them on a command line or in an environment Ansible sets, since both are visible to other processes.

**A backup restores onto the same Postgres version or a newer one.** One taken on 26.04 (Postgres 18) doesn't restore onto a 24.04 server (Postgres 16); one taken on 24.04 restores onto 26.04. The restore reads the backup's version from the header of `database.dump` first, and on an older Postgres it stops before it changes anything, naming both versions.

## Removing an instance

Stop and disable the unit and remove its drop-ins, remove the vhost and the certificate, drop the database and role, stop the user's remaining processes, delete the Linux user, its group and its home. Nothing of the instance is left on the server except its lines in the journal.
