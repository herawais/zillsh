---
id: T-017
title: Odoo prerequisites on every server
area: ansible
status: todo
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
