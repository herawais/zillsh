---
id: T-017
title: Odoo prerequisites on every server
area: ansible
status: done
depends_on: []
---

# T-017: Odoo prerequisites on every server

## Goal

A bootstrapped server can run any supported Odoo version natively: system libraries, wkhtmltopdf, the Python versions Odoo needs, and the systemd template every instance uses. Deploying an instance (T-018) then only adds what is specific to that instance.

## Context

- [infra/ansible/AGENTS.md](../../infra/ansible/AGENTS.md)
- [server-layout.md](../architecture/server-layout.md) and [playbook-contract.md](../architecture/playbook-contract.md): `server_bootstrap`
- [open.md](../decisions/open.md): decisions 6 (Odoo versions) and 19 (Odoo runtime)

## Deliverables

- **A role `odoo_deps`, added to `server_bootstrap`:**
  - The system packages Odoo and its Python requirements need to install and run on Ubuntu 24.04: build tools and headers for packages without wheels (`psycopg2`, `python-ldap`), `git`, `acl`, and fonts.
  - wkhtmltopdf 0.12.6.1-3 from the wkhtmltopdf packaging releases (the `jammy` package for the server's architecture), checked against a pinned SHA-256.
  - `certbot` with its Nginx plugin, for instances with Let's Encrypt certificates (T-018).
- **Python for Odoo, installed by `uv` as root into `/opt/zill/python`** (readable by all, writable by root only): one interpreter per Python version the supported Odoo versions need. The version for each Odoo version is a role default:

  | Odoo | Python |
  |---|---|
  | 16.0, 17.0 | 3.10 |
  | 18.0 | 3.12 |
  | 19.0 | 3.12 |

- **The systemd template `zill-odoo@.service`,** following the server layout: runs as `zill_%i`, reads `/opt/zill/instances/%i/instance.env` for the Odoo source path, starts `venv/bin/python <odoo-bin> -c odoo.conf`, restarts on failure, and limits memory (`MemoryMax`, default 2G, overridable per instance in `instance.env` later). Sandboxing: `NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=strict` with `ReadWritePaths` limited to the instance's home.
- **The contract:** `server_bootstrap`'s result also reports `python_versions` (a list) and `wkhtmltopdf_version`. Update `playbook-contract.md` and `server-layout.md` (`/opt/zill/python`, the template unit).

## Acceptance criteria

1. `dc run --rm dev ansible-lint infra/ansible` passes on the production profile.
2. On a fresh test server, `run-on-testserver.sh server_bootstrap` exits 0; a second run reports `changed=0`.
3. The result file includes `python_versions` with 3.10 and 3.12, and `wkhtmltopdf_version`.
4. On the test server: `wkhtmltopdf --version` prints 0.12.6.1 (with patched qt); `/opt/zill/python` holds both interpreters, owned by root and readable by others; `systemctl cat zill-odoo@.service` shows the template; `certbot --version` works.
5. As a non-root user on the test server, `uv venv --python 3.12` with `UV_PYTHON_INSTALL_DIR=/opt/zill/python` and `UV_PYTHON_DOWNLOADS=never` creates a working venv.

## Out of scope

Instances, Odoo source checkouts, Odoo Enterprise.

## Notes

**Done.** All five acceptance criteria were run and pass. On a fresh test server (arm64) the bootstrap takes about 3 minutes and makes 22 changes; the second run takes 18 seconds with `changed=0`. Result: Python `["3.10.22", "3.12.16"]`, wkhtmltopdf `0.12.6.1`. As a user without sudo, `uv venv --python 3.12` with `UV_PYTHON_INSTALL_DIR=/opt/zill/python` and `UV_PYTHON_DOWNLOADS=never` made a working venv.

**Open decisions:** used the defaults for 6 (Odoo 16.0 to 19.0) and 19 (Python 3.10 for 16.0 and 17.0, 3.12 for 18.0 and 19.0; 2 GB memory limit), as `odoo_deps_python_versions` and `odoo_deps_memory_max`.

**Choices made here:**

- **Packages:** Odoo's own list for installs from source (libpq, LDAP, SASL, XML and image headers) plus `build-essential`, `git`, `acl`, `fonts-dejavu-core` and `fonts-noto-cjk` (the CJK fonts Odoo's official image ships), `certbot` and `python3-certbot-nginx`. I checked by hand that psycopg2 and python-ldap compile against the uv Python as a non-root user.
- **wkhtmltopdf:** the jammy package for the server's architecture (amd64 and arm64 hashes pinned; any other architecture stops with a message). It installs cleanly on 24.04 because `libssl3t64` provides `libssl3`. dpkg reports it as `1:0.12.6.1-3.jammy`, which is what the role checks to skip the download.
- **Python:** `uv python install --no-bin`, so nothing lands on root's PATH. uv leaves its `.lock` world-writable; the role sets it to 0644, and a non-root `uv venv` still works. Venvs point at the minor-version link (`cpython-3.12-linux-…`), so a Python patch upgrade reaches them.
- **`python_versions` reports full versions** (`3.10.22`), sorted, like the other version fields.
- **The unit template** reads `ZILL_ODOO_SOURCE` from `instance.env`. It has no `Group=`, so systemd applies the user's groups, `zill` included, which the shared source needs. I tested it by hand with a fake instance: it runs as `zill_<id>` in groups `zill_<id>` and `zill`, only the home is writable, `/tmp` and `/var/tmp` are private, `MemoryMax` is 2 GiB, and the Postgres socket is reachable under `ProtectSystem=strict`.

**Deviation from the task text:** systemd never reads resource limits such as `MemoryMax` from an `EnvironmentFile`, so "overridable per instance in `instance.env`" cannot work. A per-instance limit has to be a drop-in, `/etc/systemd/system/zill-odoo@<id>.service.d/`. The server layout now says so. The layout also said "memory and CPU limits"; no task or decision sets a CPU limit, so it now says memory only.

**For T-018 and the owner:**

- The test server image has no `curl`, which T-018's criterion 3 uses on the server. Either the platform area adds it to `infra/docker/testserver.Dockerfile` (Ubuntu cloud images ship it), or T-018 checks with Python.
- The layout still says Nginx sends websocket traffic to the gevent port; with threaded mode (open decision 19) one port serves both. T-018 should correct it.
- The root `AGENTS.md` suggests `dc down -v`, which also tries to delete the shared `zill-pnpm-store` volume. I changed the ansible brief to `dc down`; the root file is the owner's.
