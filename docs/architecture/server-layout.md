# Managed server layout

> **Status: proposal.** Build to it as written (open decision 3 in [open.md](../decisions/open.md)). The owner may change it. Owned by the ansible area.

What a server looks like once Zillsh manages it over SSH. The cluster Zillsh runs in is also among a team's servers, and none of this applies to it: see [decision 0017](../decisions/0017-instances-in-a-cluster.md) and [runtime-image.md](runtime-image.md). The ansible roles create exactly this, and the engine relies on these names.

## Access

Zillsh connects over SSH as a user with passwordless sudo, or as root. Zillsh does not change the server's SSH or firewall settings, except on a server that holds a [backup folder](#a-backup-folder): one sshd drop-in that applies to the backup user alone.

The bootstrap checks this first, without sudo. If the user is neither root nor has sudo without a password, it stops before anything runs as root, with "The user `<user>` needs sudo without a password, or log in as root."

No user on the server may be named `zill`: that user's private group would be the shared group every instance joins. The bootstrap stops with an explanation if it finds one.

## Server-wide

| Thing | Where |
|---|---|
| Zillsh's root | `/opt/zill/` |
| The Zillsh host itself | Can also be a managed server ("This server"): Zillsh's own install stays in `/opt/zillsh/`, beside `/opt/zill/` |
| Shared Odoo source | `/opt/zill/src/<version>/odoo/`, for example `/opt/zill/src/17.0/odoo/`: a shallow clone of that branch of `github.com/odoo/odoo`, or of the mirror the engine names ([`zill_odoo_repo`](playbook-contract.md#mirrors)), made by the first deploy of the version on the server |
| Shared group | `zill`. Every instance user is a member |
| Postgres | One native cluster from the Ubuntu package, the version that release ships (see [By Ubuntu release](#by-ubuntu-release)): `main`, on port 5432, run by its own unit `postgresql@<version>-main`. The postgres role creates `main` when the package didn't, beside the Zillsh installer's own cluster on 5433 ("This server" without Docker). See [Postgres's cluster is checked](#postgress-cluster-is-checked) |
| Nginx | From the Ubuntu package. Zillsh's vhosts are named `zill-*` and Zillsh touches no others. Besides the instances' sites, Zillsh adds a default HTTPS site and the server-name hash sizes, see [Nginx's own files](#nginxs-own-files) |
| uv | `/opt/zill/uv/<version>/`, linked from `/usr/local/bin/uv` and `/usr/local/bin/uvx` |
| Python for Odoo | `/opt/zill/python/`, installed by `uv` as root: one interpreter per Python version the supported Odoo versions need (3.10 for 16.0 and 17.0, 3.12 for 18.0 and 19.0). Readable by everyone, writable by root only. No system Python is used for Odoo |
| Build packages | From Ubuntu: a compiler and the headers Odoo's Python requirements build against (libpq, LDAP, SASL, XML and image libraries), `git`, `acl`, and fonts for PDF reports |
| wkhtmltopdf | Package `wkhtmltox` 0.12.6.1-3 with patched Qt, the jammy build from the wkhtmltopdf packaging releases, on 24.04 and 26.04 alike: `/usr/local/bin/wkhtmltopdf` |
| certbot | From the Ubuntu package, with its Nginx plugin and its Cloudflare DNS plugin (`python3-certbot-dns-cloudflare`) |
| rclone | Package `rclone` 1.76.0, the official build from rclone's GitHub releases: `/usr/bin/rclone`. See [Backups](#backups) |
| Instance unit template | `/etc/systemd/system/zill-odoo@.service`, see [The unit template](#the-unit-template) |
| Mail catcher | Mailpit, `/opt/zill/mailpit/<version>/mailpit`, run by `zill-mailpit.service` as a dynamic user (open decision 11). SMTP on 127.0.0.1:1025, its API and web UI on 127.0.0.1:8025. Any SMTP user name is accepted and becomes the message's tag. Messages in `/var/lib/zill-mailpit/`, the newest 500 kept |
| Zillsh's own Odoo modules | `/opt/zill/addons/`, root's: folders mode 0755, files 0644, so every instance reads them and none can change them. Holds `zillsh_login/`, which turns Zillsh's [login links](playbook-contract.md#login-links) into sessions, loaded server-wide and never installed in a database. Put by the bootstrap, and kept current by every `instance_deploy` and `instance_configure`, so a server bootstrapped before it gets it before an `odoo.conf` names it. No `__pycache__`: Odoo, run as an instance's user, can't write one there, and Python compiles the module in memory at each start. On an instance's addons path only with login links, see [How the pieces connect](#how-the-pieces-connect) |
| Zillsh's page for stopped instances | `/opt/zill/www/zillsh-stopped.html`, root's, mode 0644 in a 0755 folder: "This instance is stopped.", served with status 503 by a [stopped instance's site](#a-stopped-instance). Written by the first `instance_stop` on the server, and by a domains run of a stopped instance |
| What removals kept | `/opt/zill/removed/`, root's, mode 0700: the filestores removals were asked to keep, see [Removing an instance](#removing-an-instance). Created by the first such removal. Kept databases are in Postgres, named `zill_<id>_removed_<yyyymmdd>` |

The shared source belongs to root and is readable by the `zill` group. No instance can write to it. Odoo Enterprise is not shared: it is one of an instance's attached repositories, checked out in that instance's home.

**Updating the shared source changes the code under every instance of that version on the server, production included.** It is therefore its own explicit action and never part of an update.

### Nginx's own files

The bootstrap adds two files of Zillsh's own, never edits another file, and adds nothing another file already sets. It first reads every file Nginx loads (`nginx -T`, kept out of the run's log), leaving these two out, and fails with Nginx's own error if Nginx refuses its configuration. After writing them, it checks `nginx -t` before it reloads Nginx.

| File | What |
|---|---|
| `/etc/nginx/sites-available/zill-default.conf`, linked into `sites-enabled` | Port 443's default server, IPv4 and IPv6 (`listen 443 ssl default_server`, `listen [::]:443 ssl default_server`), with `ssl_reject_handshake on`. A name no site claims over HTTPS, such as a domain still waiting for its certificate, fails the TLS handshake instead of landing on another instance's site behind a certificate warning. A client that sends no name (SNI) is refused too |
| `/etc/nginx/conf.d/zill-server-names.conf` | `server_names_hash_bucket_size 320` and `server_names_hash_max_size 4096`, so Nginx holds up to 20 domains per instance on a busy server. A name takes 8 bytes plus its length and 2, rounded up to 8, and a bucket keeps 8 more: a bucket of 320 fits names of 253 characters, the longest a host name can be |

- **When another site already claims 443's default server,** a `listen` on port 443, at any address, with `default_server` (or `default`, its old name), Zillsh leaves that site alone and has no `zill-default.conf`: the bootstrap removes its own, if any, and says so in the run's log, naming the site. A domain without a certificate, opened over `https://`, then reaches that site. The installer's own site `zillsh` ("This server") claims no default.
- **A hash size another file already sets** (in `nginx.conf`, say) is left to that file and not written in `zill-server-names.conf`, since Nginx refuses a directive set twice. When other files set both, the file holds only its comment.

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
| Submodule keys | `/opt/zill/instances/<id>/.ssh/submodules/`, mode 0700, only while an update checks the repositories out: per repository that chose any, a folder `<repo id>/` with the keys, mode 0600, and the URLs they are for. The update removes it whether it succeeds or fails; the next one removes what a killed one left ([decision 0018](../decisions/0018-submodule-keys.md)) |
| Git hosts' keys | `/opt/zill/instances/<id>/.ssh/known_hosts`, accepted on first contact (open decision 21) |
| Odoo data directory (filestore, sessions) | `/opt/zill/instances/<id>/data/` |
| Used login links | `/opt/zill/instances/<id>/data/zillsh_login_nonces`, mode 0600, made by Odoo at the first [login link](playbook-contract.md#login-links): a line `<until> <nonce>` per link used, kept until its expiry plus 30 seconds (`<until>`, Unix seconds), then pruned. A few lines at most. Not backed up or copied |
| Odoo config | `/opt/zill/instances/<id>/odoo.conf`, mode 0600 |
| Build constraints | `/opt/zill/instances/<id>/build-constraints.txt`, owned by root: build dependencies pip must use for the instance's Odoo version when it builds a package that has no wheel |
| The instance's Python requirements | `/opt/zill/instances/<id>/extra-requirements.txt`, owned by root, mode 0644: the instance's own requirements text, comments included, as the last update or `instance_configure` installed it. The next run uninstalls the packages it no longer lists. Empty when there are none |
| Unit environment | `/opt/zill/instances/<id>/instance.env`, owned by root: `ZILL_ODOO_SOURCE`, the instance's shared Odoo source, for example `/opt/zill/src/17.0/odoo` |
| systemd unit | `zill-odoo@<id>.service`, from the one template unit. Enabled while the instance runs, disabled while it is [stopped](#a-stopped-instance) |
| Postgres role | `zill_<id>` |
| Database | `zill_<id>`. Created with only `base` installed, see [The database](#the-database) |
| Nginx vhost | `/etc/nginx/sites-available/zill-<id>.conf`, linked into `sites-enabled`: server blocks for each of the instance's domains, see [The instance's site](#the-instances-site) |
| Certificates, with Let's Encrypt | One per domain: `/etc/letsencrypt/live/<domain>/`, certbot's certificate named after the domain, renewed by certbot's timer, except a domain proven through Cloudflare's DNS: issued with `--no-autorenew` and renewed by Zillsh (playbook contract, [Through Cloudflare's DNS](playbook-contract.md#through-cloudflares-dns)), until its domain goes back to HTTP: that renewal puts it back on the timer. Each certificate's renewal settings are certbot's, in `/etc/letsencrypt/renewal/<domain>.conf` |
| Cloudflare token, while certbot uses it | `/run/zill-cloudflare.<random>/cloudflare.ini`: root's, mode 0600 in a 0700 folder, in memory, holding `dns_cloudflare_api_token`, only during a run that gets or renews a certificate through Cloudflare's DNS, removed when its certbot commands end. A run that is killed cannot remove it: the next such run on the server more than a day later does, or a restart |
| The instance's domains | `/opt/zill/instances/<id>/domains.txt`, owned by root, mode 0644: one domain per line, as the last deploy or domains run applied them. The next run deletes the certificates of the domains it no longer lists |
| Ports | One HTTP port and one gevent port, chosen by the API, listening on 127.0.0.1 only. Threaded Odoo (`workers = 0`, the default) leaves the gevent port unused; prefork Odoo (`workers` above 0, from the instance's settings) serves websockets on it (open decision 19) |
| Logs | journald: `journalctl -u zill-odoo@<id>` |

## How the pieces connect

- **Database access uses peer authentication.** The Linux user `zill_<id>` connects over the unix socket as the Postgres role of the same name. There is no database password anywhere. The role owns its one database and can neither create databases nor connect to another instance's: every instance database revokes `CONNECT` from `PUBLIC`.
- **Odoo config** sets the database name, a database filter matching only that database, the database manager disabled (and a random `admin_passwd`, made on the first deploy and kept), proxy mode on, threaded mode (`workers = 0`), both ports on 127.0.0.1, `data_dir`, and the addons path.
  - **The addons path,** in this order: each Addons repository in the order the instance lists them, then the Enterprise repository, then Odoo's own addons (`/opt/zill/src/<version>/odoo/odoo/addons` and `…/odoo/addons`). Each repository adds every folder in it that directly holds modules, sorted (hidden folders, symbolic links and folders inside modules are not searched). A module in two repositories loads from the first.
  - **Login links,** when the engine passes Zillsh's public key ([Login links](playbook-contract.md#login-links)): `/opt/zill/addons` comes first on the addons path, once, and Zillsh's lines also hold `server_wide_modules` (the instance's own, or Odoo's default for the version, with `zillsh_login`), `zillsh_login_public_key` (the public key, base64 of its 32 bytes) and `zillsh_instance_id`. Nothing secret: the key can only check links, not make them.
  - **The instance's own lines** follow Zillsh's, under the comment `; From the instance's configuration in Zillsh.`, as the instance's text gives them, comments included. They never set a key Zillsh writes, nor one key twice, since Odoo refuses a file with a key twice; a `workers` line replaces Zillsh's `workers = 0` in place, and with login links a `server_wide_modules` line is merged into Zillsh's.
- **Nginx** sends every request to the HTTP port. Websockets (`/websocket`) go there too while Odoo runs threaded, which serves both on one port, and to the gevent port when `workers` is above 0 (open decision 19). Uploads may be as large as Odoo's own limit, 128 MB. Odoo is never reachable except through Nginx. With Let's Encrypt, port 80 redirects each domain that has its certificate to HTTPS.
- **systemd** runs Odoo as `zill_<id>` from the template unit, with a memory limit per instance.
- **Mail** of instances off production goes to Mailpit: `odoo.conf` sends it to 127.0.0.1:1025 as the SMTP user `zill_<id>`, so each message is tagged `zill_<id>`. Production instances use Odoo's own outgoing mail settings. Outgoing mail servers set up in an instance's database take precedence over `odoo.conf`.

## The instance's site

An instance has a list of domains, at most 20, each unique across Zillsh. One is the main domain, the instance's host name, which always serves Odoo. Each other domain either serves Odoo too (Odoo's multi-website needs it) or redirects to the main domain. `zill-<id>.conf` holds, for each domain, in the list's order:

- **A server block on port 80,** `server_name <domain>`:
  - **`/.well-known/zillsh-check`** answers the instance's id (`k3x9m2pa`), `text/plain`, before any redirect. Zillsh fetches it over HTTP to check that the domain reaches this instance.
  - **certbot's challenge** gets through: the block uses locations only, never a server-wide `return`, and certbot adds its challenge as a location of its own.
  - **With a certificate:** everything else gets a 301 to `https://<domain>`, with the same path.
  - **Without one:** the domain serves Odoo over HTTP, or a redirecting domain sends a 301 to the main domain.
- **A server block on port 443,** only for a domain with a certificate: `ssl_certificate` and `ssl_certificate_key` from `/etc/letsencrypt/live/<domain>/` (`fullchain.pem`, `privkey.pem`). It serves Odoo, or sends a 301 to the main domain. A domain without one, opened over `https://`, fails the handshake at the [default HTTPS site](#nginxs-own-files).

A redirect to the main domain keeps the path and goes to `https://<main domain>` when the main domain has its certificate, else to `http://<main domain>`.

**Login links:** while the instance's `odoo.conf` has the login lines, each server block also has `location = /zillsh/login` with `access_log off`, doing what `/` does in that block, and no error log where it proxies to Odoo, so no link's token reaches Nginx's logs. While stopped, its page comes from a named location that logs nothing either, since Nginx logs a request where it ends.

**Certificates,** with the team's Let's Encrypt setting, are one per domain, so a domain whose DNS doesn't point here yet never blocks the others. A deploy or a domains run asks for each missing one, serving the domain over HTTP first for the challenge. A certificate that fails never fails the run: the domain stays on HTTP until a later run gets it. When a domain leaves the list, its certificate is deleted once the site no longer names it, unless another site on the server names that domain: it moved to that instance, or it is a site of the server's own, such as Zillsh's dashboard, and the certificate stays.

### A stopped instance

`instance_stop` stops the unit and disables it, so a reboot doesn't start it: a disabled unit is what makes an instance stopped, for every playbook. Its home, `odoo.conf`, database, filestore and certificates stay as they are. `instance_start` enables and starts it again.

While it is stopped, its site keeps the same server blocks, but in each, where Odoo or the 301 to the main domain would be, every request gets Zillsh's page, `/opt/zill/www/zillsh-stopped.html`, with status 503, whatever its method or path:

- **`/.well-known/zillsh-check`** still answers the instance's id on port 80, and **certbot's challenge** still gets through.
- **A domain with a certificate** still redirects port 80 to HTTPS, and its block on port 443 serves its certificate and the page.
- **The page** is served through an internal location, `/zillsh-stopped.html`, that `error_page 503` points to; requested directly, that path answers 404.

A domains run keeps the page, asking for, renewing and deleting certificates as for a running instance. A restore swaps in the backup and leaves the instance stopped. Deploys and settings changes would start it, so the engine doesn't run them on a stopped instance.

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

A backup goes from the server straight to a backup storage, S3-compatible or SFTP, copied by rclone; the control plane never holds it. A backup is two objects under its key: `database.dump`, the database in `pg_dump`'s custom format, and `filestore.tar.gz`, the contents of `data/filestore/zill_<id>/`. A database-only backup is `database.dump` alone ([decision 0015](../decisions/0015-backups-like-odoo.md)). On SFTP they are files in the folder `<path>/<key>/`.

Beside them, `odoo.zip` is Odoo's own backup zip of a full backup (`dump.sql`, `filestore/`, `manifest.json`), once [`backup_export`](playbook-contract.md#backup_export) has built it. It streams from the storage, through the server, back to the storage, so it needs no disk on the server that builds it.

| Thing | Where |
|---|---|
| Storage credentials, during a backup, a restore, a deploy from a backup or an export only | `/run/zill-rclone.<random>/rclone.conf`: root's, mode 0600 in a 0700 folder, in memory, removed when the run ends. A run that is killed cannot remove it: the first such run on the server more than a day later does, or a restart. For SFTP, the same folder also holds `known_hosts`, the SFTP server's recorded host key, and `sftp_key`, the storage's private key, both 0600. With a password, `sftp_password` (0600) is there only until `rclone obscure` has read it; `rclone.conf` then holds the password obscured |
| The backup being restored, or deployed from | Database `zill_<id>_restore` and folder `data/filestore/zill_<id>_restore/` (none for a database-only backup), owned like the instance's own, until they are swapped in |
| What a restore replaced | Database `zill_<id>_old` and folder `data/filestore/zill_<id>_old/`, until the restore ends |

`pg_dump`, `pg_restore` and `tar` run as the instance's user and role, so a backup can neither read nor write anything outside its instance. rclone runs as root, so no instance can read the credentials. Nothing passes them on a command line or in an environment Ansible sets, since both are visible to other processes. An export, which belongs to no instance, runs `pg_restore` as `nobody`: it only turns the dump into SQL, and connects to no database.

**A backup restores onto the same Postgres version or a newer one.** One taken on 26.04 (Postgres 18) doesn't restore onto a 24.04 server (Postgres 16); one taken on 24.04 restores onto 26.04. The same holds for a deploy from a backup and an export. The restore reads the backup's version from the header of `database.dump` first, and on an older Postgres it stops before it changes anything, naming both versions.

**Over SFTP,** rclone checks the SFTP server's host key on every connection, against the one Zillsh recorded, and runs no command there: SFTP alone.

### A backup folder

A managed server can hold a folder that instances on any server, this one included, back up to over SFTP ([`backup_folder`](playbook-contract.md#backup_folder), decision 0011). One per server.

| Thing | Where |
|---|---|
| The backup folder | `zill_backup_folder`, for example `/srv/zillsh-backups/`: root's, mode 0755. It and every folder above it are root's and writable by root alone, as sshd requires of the folder it locks a user into. The SFTP user sees it as `/` |
| The backups | `<folder>/backups/`, which the SFTP user sees as `/backups`: the user's, mode 0700, so no other user on the server, instance users included, can read a backup. A backup is `backups/<key>/database.dump` and `backups/<key>/filestore.tar.gz`, with `odoo.zip` once exported. New files are 0600 and folders 0700 |
| The SFTP user | `zillsh-backup`, a system user in its own group: no shell (`/usr/sbin/nologin`), no password |
| Its home | `/var/lib/zillsh-backup/`, root's, mode 0755. It holds only `.ssh/` (root's, 0755) and `.ssh/authorized_keys` (root's, 0644): the storage's public key, one line, after `restrict`. Root's, so the user can't change which keys log in as it |
| The sshd drop-in | `/etc/ssh/sshd_config.d/zillsh-backup.conf`, root's, mode 0644: a `Match User zillsh-backup` block, see below |

The drop-in applies to `zillsh-backup` alone, and leaves every other login, the management user's included, as it was:

```
Match User zillsh-backup
  ChrootDirectory <folder>
  ForceCommand internal-sftp -u 0077
  AuthorizedKeysFile /var/lib/zillsh-backup/.ssh/authorized_keys
  PubkeyAuthentication yes
  AuthenticationMethods publickey
  DisableForwarding yes
  PermitTunnel no
  PermitTTY no
  PermitUserRC no
```

- **SFTP alone, in the folder:** `internal-sftp`, chrooted to the folder, so no command and no shell. No forwarding of any kind, no tunnel, no terminal.
- **Its key alone:** `AuthorizedKeysFile` names the user's own file, whatever the server's own setting, and only a key logs in, never a password.
- **sshd is checked before it reloads:** each change to the drop-in is checked with `sshd -t` first. A drop-in that sshd refuses is taken back, and sshd keeps running as it was, so no one is locked out.
- **The host key** that backups check is the server's own, the one Zillsh recorded when the server was added.

**Taking it down** deletes the user, its group, its home and key, and the drop-in (checked with `sshd -t` before the reload). The backups stay in the folder, handed to root with everything in them, unless the removal is asked to delete them. The folder itself stays.

**Links in the folder are never followed.** The SFTP user can make a symbolic link that points anywhere on the server. When Zillsh hands the backups to the user or to root, links are changed themselves, never what they point to.

## Removing an instance

Stop and disable the unit and remove its drop-ins, remove the vhost and the certificates of its domains (the host name's, and those in `domains.txt` that no other site names), drop the database and role, stop the user's remaining processes, delete the Linux user, its group and its home. Nothing of the instance is left on the server except its lines in the journal, and what the removal was asked to keep.

A removal can keep two parts, each under a name no other removal and no instance can take. `<yyyymmdd>` is the removal's date in UTC, and when the name is taken, `-2`, `-3` and so on follow it:

| Kept part | Where | Owned by |
|---|---|---|
| The database | Renamed `zill_<id>_removed_<yyyymmdd>`, for example `zill_k3x9m2pa_removed_20261213`, or `zill_k3x9m2pa_removed_20261213-2` | `postgres`, the database and everything in it. `CONNECT` stays revoked from `PUBLIC`, and the instance's role is dropped, so no instance can connect to it. No instance's database can take the name: theirs are `zill_<id>` |
| The filestore | `data/filestore/` moved, before the home is deleted, to `/opt/zill/removed/<id>-<yyyymmdd>/filestore/`, for example `/opt/zill/removed/k3x9m2pa-20261213/filestore/zill_k3x9m2pa/` | `root`, everything in it. `/opt/zill/removed/`, `<id>-<yyyymmdd>/` and `filestore/` are mode 0700 |

Only the instance's own filestore moves: if a link in its home leads elsewhere, the removal stops before it deletes the user and the home. Zillsh tells where each kept part went (in the removal's log and its result), but doesn't track them: deleting one is the server's owner's to do, as root (`DROP DATABASE`, `rm -r`).
