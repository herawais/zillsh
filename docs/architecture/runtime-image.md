# The runtime image

What every pod and Job of an Odoo instance in a cluster runs ([decision 0017](../decisions/0017-instances-in-a-cluster.md)): `herawais/zillsh-odoo`, tagged with Zillsh's version, for amd64 and arm64. Platform writes this contract; the engine reads it.

The image holds the tools and Zillsh's scripts, and no Odoo source. An instance's code comes as a **release**: one archive on the instance's volume, which each pod unpacks to its own disk.

- **Source:** `infra/docker/odoo.Dockerfile` and `infra/docker/odoo/`. **Test:** `infra/docker/odoo-test.sh`, which runs each script as a pod would.
- **Base:** Ubuntu 26.04, with what [a server gets](server-layout.md): the same Python versions, wkhtmltopdf, uv, rclone, libraries and compiler. Also Postgres 18's client tools, Nginx, git, ssh and zstd.

## How a pod runs it

- **User:** `1000:1000`, named `odoo`. The image fits the `restricted` standard: `runAsNonRoot`, no capabilities, no privilege escalation, `readOnlyRootFilesystem: true`.
- **`/tmp`** must be an `emptyDir` in every container, one of its own. It is also `HOME`.
- **Scripts** are in `/opt/zillsh/bin/` and take no arguments, `check-storage` apart. `Command` below is the container's `command`.

| Path | What to mount | In |
|---|---|---|
| `/release` | An `emptyDir`: the pod's own copy of the release. Shared by `fetch` and `build`; by `unpack` and the containers after it, read-only for these | `fetch`, `build`, `unpack`, `database`, `run` |
| `/releases` | The volume's folder `releases`. Read-only but for `build` | `build`, `unpack` |
| `/data` | The volume's folder `data`: Odoo's filestore and sessions. Read-only in `backup` | `database`, `run`, `backup`, `restore`, `copy`, `delete-filestores` |
| `/source` | The folder `data` of the volume of the instance to copy, read-only | `copy` |
| `/run/zillsh/input` | A ConfigMap with `<script>.json` for each script that runs, such as `fetch.json` | all but `unpack`, `run`, `nginx`, `check-storage` |
| `/run/zillsh/keys` | A Secret: one entry per repository with a deploy key, named by the repository's id; and `<id>.submodules` for one that chose [submodule keys](#fetch) | `fetch` only |
| `/run/zillsh/storage` | A Secret with `storage.json`: the [backup storage](#the-backup-storage) and its credentials | `backup`, `restore`, `export` only |
| `/run/zillsh/odoo` | A Secret with `odoo.conf` | `database`, `run` |
| `/run/zillsh/admin` | A Secret with `password`, the new database's admin password | `database`, to create |
| `/etc/nginx/conf.d` | A ConfigMap with the instance's sites, `*.conf` | `nginx` |
| `/volume` | The whole volume | `check-storage`, and the step that makes the folders |

**The volume's folders:** before the first `build`, a container with the whole volume at `/volume` runs `mkdir -p /volume/data /volume/releases`. Kubernetes would make a missing `subPath` as root, and Odoo couldn't write to it. User 1000 must be able to write to the volume's top folder; NFS ignores a pod's `fsGroup`.

**Memory:** files a container writes count against its limit until they are on disk, so `unpack` was killed at 400 MiB in T-128. Give `unpack` 1 GiB and `build` 2 GiB; the second is an estimate.

## What a script prints

- **Its log,** on standard output and standard error. A step starts with a line `TASK [<name>] ***`, as Ansible's do.
- **Its result,** on success: the last line, `ZILLSH-RESULT ` and one JSON object. Leave this line out of the run's log. It may be long: a repository's `requirements.txt` is up to 64 KB. Read it as data from the instance: `build` runs the instance's own code, which could print such a line too, so take the last one and check its shape.
- **Its failure:** the last line, `Zillsh: <message>`, one line, for the user.

| Exit code | Meaning |
|---|---|
| 0 | Done |
| 1 | Failed, for the reason in the last line |
| 2 | The input breaks this contract: a bug in the engine |
| 137 | Killed, most often for memory. There is no last line |

No script prints a secret or passes one as an argument.

## fetch

`/opt/zillsh/bin/fetch`, into an empty `/release`. It fetches Odoo's source and every repository, and runs none of their code. **It is the only container that may mount the deploy keys,** and its `/tmp`, where it copies them for ssh, should be in memory (`medium: Memory`).

`fetch.json`:

| Field | Example | Meaning |
|---|---|---|
| `odoo_version` | `"17.0"` | One of the supported versions |
| `odoo_commit` | `""` or a full SHA | Optional. Empty: the branch's newest commit. To build again with the same Odoo, pass the last result's |
| `odoo_repo` | `"git://mirror/odoo.git"` | Optional, for development: in place of `https://github.com/odoo/odoo.git` |
| `repositories` | | As `zill_repositories` of [`instance_deploy`](playbook-contract.md#instance_deploy), in the same order, without `deploy_key` and `submodule_keys`: `id`, `url`, `branch`, `commit`, `kind` |
| `known_hosts` | | Optional: the last result's `known_hosts`. A git host's key is accepted on first contact and checked from then on, if the engine keeps this |

Result:

| Field | Meaning |
|---|---|
| `odoo_version`, `odoo_commit` | What was fetched |
| `repositories` | One object per repository, in the input's order: `id`, `kind`, `commit`, `commit_message`, `modules`, `requirements`, as `instance_deploy` reports them. A `requirements.txt` that links to a file outside the repository is reported as `""` |
| `duplicates` | As `instance_deploy` reports them |
| `addons_paths` | The folders of the addons path, as pods have them. For display: the scripts set it themselves |
| `known_hosts` | To keep for the next run |

**Submodule keys** ([decision 0018](../decisions/0018-submodule-keys.md)): the entry `<repository id>.submodules` of the keys is a JSON list of `{"url": …, "deploy_key": …}`, as `submodule_keys` of [`instance_deploy`](playbook-contract.md#instance_deploy), and works the same: git gets such a key for exactly that repository while it checks out this one's submodules, by the servers' own `submodule_ssh.py`. The keys are never in `fetch.json`.

Messages: `Could not read repository <url>: <git's error>` for each one, `Repository <url> has no commit <commit>`, `Could not check out repository <url>: …`, `Could not fetch Odoo <version> from <url>: …`.

## build

`/opt/zillsh/bin/build`, after `fetch` in the same pod, with the same `/release`. It installs the Python packages, compiles bytecode, and packs `/releases/<release>.tar.zst`. It runs code from the packages, so it gets no key and no password.

The archive has no `.git`, and no browser tests (`static/tests`) of Odoo's own or Enterprise's modules. Python tests stay, since some modules import theirs or read files of them when Odoo runs. It gets its name only once complete; a build that fails leaves the other releases as they were. Run one build at a time for an instance.

`build.json`:

| Field | Example | Meaning |
|---|---|---|
| `release` | `"b7k2m9qa"` | The new release's name: letters, digits, `-` and `_` |
| `requirements` | `"phonenumbers==8.13.40\n"` | Optional: the instance's own Python requirements, already checked. Changing them needs a new release |
| `keep` | `["a1"]` | Optional: after success, every release but these and the new one is deleted. Pass the running one. Without `keep`, nothing is deleted |

Result: `release`; `arch`, `amd64` or `arm64`, the only processor it runs on (the node label `kubernetes.io/arch`); `size` and `unpacked_size` in bytes; `deleted`, the names deleted.

pip's and uv's own variables work, such as `PIP_INDEX_URL` and `UV_DEFAULT_INDEX` for a package mirror.

## unpack

`/opt/zillsh/bin/unpack`, with `ZILL_RELEASE` naming the release: the first step of every pod that runs Odoo. It empties `/release` first, so it may run again. It fails when the release is missing or was built for another processor. No result line.

## database

`/opt/zillsh/bin/database`, after `unpack`, **while the instance's Odoo is stopped**. It works on `odoo.conf`'s `db_name`, which must exist: the engine creates the database, empty and owned by the instance's role.

`database.json`:

| Field | Example | Meaning |
|---|---|---|
| `create` | `{"language": "fr_FR", "country": "BE", "demo": false}` | Optional: fill the empty database, as `zill_database: create` does. `country` may be `""`. The admin password comes from its file, taken whole, a final line break included |
| `neutralize` | `true` | Optional, `false`. For a database that `restore` or `copy` filled, of an instance that isn't production: Odoo's own `neutralize`, then a database secret and UUID of its own, as a server does. Not with `create` |
| `mail_catcher` | `true` | Optional, `false`. With `neutralize`: the instance's mail goes to the [mail catcher](cluster-layout.md#the-mail-catcher), so the mail server Odoo's `neutralize` adds is deleted |
| `upgrade` | `"none"`, `"all"` or `["sale_custom"]` | Optional, `none`: as `zill_upgrade` |

Result: `database`, `created` or `kept`; `duplicates` and `skipped_upgrades`, as `instance_deploy` reports them.

`create` refuses a database that has tables. After a failed one, drop the database, create it again, and run it again.

`neutralize` runs before `upgrade`. Odoo's own adds an active mail server at the host `invalid`, so that no mail leaves. It stays, unless `mail_catcher` says that mail is caught; a server always deletes it. The admin password stays the copied one, as on a server: only `create` sets it.

## The backup storage

`storage.json` has the playbooks' variables for a storage, by their names and rules: [`instance_backup`](playbook-contract.md#instance_backup)'s `zill_storage_kind`, and `zill_s3_*` or `zill_sftp_*`. Backups are the same as a server's: the same keys, files and formats, so each reads the other's.

- **Only `backup`, `restore` and `export` may mount it,** and none of them runs an instance's code. Never put a container that does, such as `database` or `run`, in a position to read it.
- **Their `/tmp` should be in memory** (`medium: Memory`): rclone's configuration, with the credentials, is a file there while they run. Nothing else is, so it stays small.
- **SFTP** checks the recorded host key on every connection.
- **Memory:** 512 MiB. rclone holds up to 128 MiB of an upload to S3. Tested with a filestore of 900 MB.
- **The database** is reached with Postgres's own variables: `PGHOST`, `PGUSER`, and `PGPASSWORD` from the role's Secret. `restore` and `copy` fill it as the instance's role, so what a backup's SQL can do is what that role can: it owns the instance's other databases too.
- **The filestore** is the folder `/data/filestore/<database>`, as Odoo names it. Links in it are never followed, and a restore or a copy leaves them out: they could lead to the credentials.

Messages about the storage and the backup are the playbooks', such as `Could not reach bucket …`, `Could not read SFTP storage …`, `Bucket … has no filestore.tar.gz under …`.

## backup

`/opt/zillsh/bin/backup`, with Odoo running or not. The database, then the filestore, go straight to the storage; the pod's disk holds neither.

`backup.json`:

| Field | Example | Meaning |
|---|---|---|
| `database` | `"zill_k3x9m2pa"` | The database, and so the filestore |
| `key` | | As `zill_backup_key` |
| `filestore` | `false` | Optional, `true`. `false`: a database-only backup, which needs no `/data` |

Result: `database_bytes`, `filestore_bytes` and `odoo_version`, as `instance_backup`. A backup that fails may leave incomplete files under its key: delete them.

## restore

`/opt/zillsh/bin/restore`: a backup into a **new, empty database and a new filestore folder**, beside the ones Odoo runs on. The engine creates the database first, owned by the instance's role. The backup may be another instance's, or a server's.

`restore.json`:

| Field | Example | Meaning |
|---|---|---|
| `database` | `"zill_k3x9m2pa_r7"` | The new database: lowercase letters, digits and `_`, at most 63 |
| `key` | | As `zill_backup_key` |
| `filestore` | `false` | Optional, `true`. Which kind of backup it is, as Zillsh recorded it |
| `odoo_version` | `"17.0"` | The instance's |
| `keep_filestore` | `"zill_k3x9m2pa"` | Optional, for a database-only backup: the database whose filestore the new one gets too, as a restore on a server keeps the instance's own. The files get a second name (a hard link), which takes no room, or are copied where the storage has no hard links. Without it, the new filestore is empty |

It checks, before it writes anything: the storage can be read, the backup is complete, and its Postgres is no newer than the cluster's or the image's `pg_restore`. Then it restores the database, checks its Odoo version, and unpacks the filestore. A database-only backup loses Odoo's asset bundles, which Odoo builds again.

Result: `{}`. After a failure the filestore folder is gone again; the engine drops the database. A killed one leaves both: drop the database, and run `delete-filestores`. A full volume fails with `The instance's volume is full: …`; a full Postgres with its own `No space left on device`.

## copy

`/opt/zillsh/bin/copy`: as `restore`, from another instance's database and filestore, which are only read, while its Odoo runs.

`copy.json`: `source`, the database to copy; `database` and `odoo_version`, as for `restore`. The source's role and password are in `ZILL_SOURCE_USER` and `ZILL_SOURCE_PASSWORD`, the second from that role's Secret: no role may read another instance's database.

Result: `{}`. It refuses a source of another Odoo version.

## export

`/opt/zillsh/bin/export`: Odoo's own zip of a full backup, `<key>/odoo.zip` beside it, with the servers' [`odoo_zip.py`](playbook-contract.md#backup_export). It streams, and needs no database and no volume.

`export.json`: `key`. Result: `zip_bytes`.

## delete-filestores

`/opt/zillsh/bin/delete-filestores`, once nothing uses them: the filestores of databases that are gone. One that isn't there is no failure.

`delete-filestores.json`: `{"databases": ["zill_k3x9m2pa"]}`. Result: `{}`. It needs no credential.

## run

`/opt/zillsh/bin/run`, after `unpack`: Odoo, as the container's one process, stopped by SIGTERM. It is ready when `/web/login` answers on `http_port`. It is the image's default command.

**`odoo.conf`** is the engine's, `[options]` first, without `addons_path`: a release brings its own, and the scripts add it, with `/opt/zillsh/addons` first when the file has `zillsh_login_public_key`. A file that has `addons_path` too stops Odoo from starting. In a pod, unlike on a server:

```ini
db_host = <the Postgres cluster's service>
db_user = <the role>
db_password = <its password; or leave it out and set PGPASSWORD>
http_interface = 0.0.0.0
http_port = 8069
gevent_port = 8072
data_dir = /data
```

The role needs CONNECT on the database `postgres` too, which Odoo opens at start and uses for live messages.

### Commands in its container

What Zillsh runs there with `pods/exec`, as user 1000 like Odoo: `bash`, the user's own shell, with `less`, `git` and `stty`; `psql`, `pg_dump` and the rest of Postgres 18's client tools; `du`, `ionice`, `pkill` and `ps`. There is no editor. `/release` is read-only; `/data` and `/tmp` aren't.

`psql` needs `PGHOST`, `PGUSER` and `PGDATABASE`, or the same as arguments. `PGPASSWORD` is in the container's environment when the engine sets it there; otherwise only `odoo.conf` has the password. Odoo's own shell, with the file `run` wrote:

```sh
/release/venv/bin/python /release/odoo/odoo-bin shell -c /tmp/odoo.conf --no-http
```

## nginx

`/opt/zillsh/bin/nginx`: Nginx with the sites in `/etc/nginx/conf.d`, on a port from 1024 up. Its `resolver` is already set to the pod's own, answers kept for 2 seconds, so an `upstream` with a `zone` can use `server <headless service>:8069 resolve`, with the Service's full name (`….svc.cluster.local`): Nginx doesn't read search domains. The stopped page is `/opt/zillsh/www/zillsh-stopped.html`. To load changed sites, start a new pod.

## check-storage

`/opt/zillsh/bin/check-storage a b` in one pod and `/opt/zillsh/bin/check-storage b a` in another, at the same time, with one new, empty volume at `/volume`. Each writes 8 MB, reads the other's, then both take one `flock` 20 times, trying again every 50 ms as `zillsh_login` does. A pod waits `ZILL_CHECK_WAIT` seconds, 300 by default, for the other to appear.

Result:

| Field | Meaning |
|---|---|
| `write_ms`, `read_ms` | The time to write 8 MB to disk, and to read the other pod's |
| `lock_error` | `null`, or why file locks don't work here. The script still exits 0: only login links need them |
| `lock_wait_ms`, `lock_wait_max_ms` | The median and longest wait for the lock, `null` with an error. The other pod holds it for 100 ms at a time, so up to about 200 ms is a good lock. `zillsh_login` gives up after 10 seconds |

It fails, exit 1, when the other pod's file never appears or reads back different.

## Changing the image

- **Releases outlive images.** After Zillsh is updated, an instance's pods run the new image with the release built on the old one. A release holds compiled packages and links to `/opt/zillsh/python/cpython-<X.Y>-linux-<cpu>-gnu`. A newer patch version of Python keeps both working. A new Ubuntu release, or another Python minor version for an Odoo version, does not: every instance then needs a new build.
- **Versions pinned twice** name each other in comments: here and in the Ansible roles. Change both.
- **Emulation:** a release builds the arm64 image on amd64. The image's own processor may only install packages; anything that compiles runs on the builder's (`--platform=$BUILDPLATFORM`).
